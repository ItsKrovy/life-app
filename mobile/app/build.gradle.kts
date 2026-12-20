import java.util.Properties
import java.net.URI

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

fun readSigningProperties(path: String): Properties? =
    rootProject.file(path).takeIf { it.isFile }?.let { file ->
        Properties().apply { file.inputStream().use { input -> load(input) } }
    }

val isolatedPilot = providers.gradleProperty("securityV2IsolatedPackage").orNull == "true"
val encryptedOnly = providers.gradleProperty("securityV2EncryptedOnly").orNull?.toBooleanStrict() ?: false
val acceptanceBuild = providers.gradleProperty("securityV2Acceptance").orNull == "true"
val directSigning = if (isolatedPilot) null else readSigningProperties("keystore.properties")
val playSigning = if (isolatedPilot) null else readSigningProperties(
    providers.gradleProperty("playSigningProperties").orElse("play-keystore.properties").get(),
)

val configuredVersionCode = providers.gradleProperty("versionCode").orNull?.toIntOrNull() ?: 5
val configuredVersionName = providers.gradleProperty("versionName").orNull ?: "3.0.0"
val issuer = providers.gradleProperty("securityV2Issuer").orElse("").get()
val securityHub = providers.gradleProperty("securityV2Hub").orElse("").get()
val securityGoogleId = providers.gradleProperty("securityV2GoogleClientId").orElse("").get()
val securityV2 = listOf(issuer, securityHub, securityGoogleId).any { it.isNotEmpty() }
require(!encryptedOnly || securityV2) { "Encrypted mode requires Security V2." }
require(!acceptanceBuild || securityV2) { "Android acceptance requires a Security V2 issuer and hub." }
if (isolatedPilot) {
    require(issuer == "https://localhost:8790" && securityHub == "https://localhost:8791" &&
        securityGoogleId == "100000000000-fictionalpilot.apps.googleusercontent.com") {
        "Isolated pilots require the local HTTPS issuer, Web app, and fictional Google audience."
    }
}
if (securityV2) {
    for (value in listOf(issuer, securityHub)) {
        val uri = URI(value)
        require(uri.scheme == "https" && uri.host != null && uri.rawPath.isEmpty() &&
            uri.rawQuery == null && uri.rawFragment == null && uri.rawUserInfo == null) {
            "Security V2 requires exact HTTPS origins"
        }
    }
    require(issuer != securityHub && securityGoogleId.matches(Regex("[0-9]+-[a-z0-9]+\\.apps\\.googleusercontent\\.com")))
    for (abi in listOf("arm64-v8a", "x86_64")) {
        require(layout.buildDirectory.file("security-v2-jni/$abi/liblife_security_pake.so").get().asFile.isFile) {
            "Build the locked Security V2 native libraries before compiling an enabled app."
        }
    }
}

android {
    namespace = "life.android"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = if (isolatedPilot) "life.android.security.pilot" else "life.android"
        minSdk = 26
        targetSdk = 36
        versionCode = configuredVersionCode
        versionName = configuredVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables.useSupportLibrary = true
        buildConfigField("boolean", "SECURITY_V2", securityV2.toString())
        buildConfigField("boolean", "SECURITY_V2_ISOLATED", (isolatedPilot || acceptanceBuild).toString())
        val shadowPaths = rootProject.file("../security-v2/shadow-paths.json").readLines().joinToString("")
        buildConfigField("String", "SHADOW_PATHS", "\"${shadowPaths.replace("\"", "\\\"")}\"")
        buildConfigField("boolean", "SECURITY_V2_VAULT_PILOT", isolatedPilot.toString())
        buildConfigField("boolean", "SECURITY_V2_ENCRYPTED_ONLY", encryptedOnly.toString())
        buildConfigField("boolean", "SECURITY_V2_VAULT_ENABLED", (isolatedPilot || encryptedOnly).toString())
        buildConfigField("String", "SECURITY_V2_ISSUER", "\"$issuer\"")
        buildConfigField("String", "SECURITY_V2_HUB", "\"$securityHub\"")
        buildConfigField("String", "SECURITY_V2_GOOGLE_ID", "\"$securityGoogleId\"")
        if (securityV2) ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    signingConfigs {
        mapOf("directRelease" to directSigning, "playRelease" to playSigning).forEach { (name, properties) ->
            if (properties != null) {
                create(name) {
                    storeFile = rootProject.file(properties.getProperty("storeFile"))
                    storePassword = properties.getProperty("storePassword")
                    keyAlias = properties.getProperty("keyAlias")
                    keyPassword = properties.getProperty("keyPassword")
                }
            }
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            manifestPlaceholders["usesCleartext"] = (!securityV2).toString()
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            manifestPlaceholders["usesCleartext"] = "false"
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    flavorDimensions += "distribution"
    productFlavors {
        create("direct") {
            dimension = "distribution"
            signingConfig = signingConfigs.findByName("directRelease")
        }
        create("play") {
            dimension = "distribution"
            signingConfig = signingConfigs.findByName("playRelease")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1,versions/9/OSGI-INF/MANIFEST.MF}"
    }
    sourceSets["main"].kotlin.directories.add("../../security-v2/kotlin/src/main/kotlin")
    sourceSets["main"].kotlin.directories.add("../../security-v2/android-common/src/main/kotlin")
    sourceSets["test"].resources.srcDir("../../security-v2/interop/fixtures")
    if (encryptedOnly) {
        val projection = rootProject.file("../shared/generated/private-snapshot.js")
        require(projection.isFile) { "Run npm ci --prefix shared and npm run build --prefix shared first." }
        sourceSets["main"].assets.directories.add(projection.parentFile.absolutePath)
        sourceSets["test"].resources.directories.add(rootProject.file("../shared/generated-fixtures").absolutePath)
    }
    if (securityV2) sourceSets["main"].jniLibs.directories.add(layout.buildDirectory.dir("security-v2-jni").get().asFile.absolutePath)
    testOptions {
        unitTests.isIncludeAndroidResources = false
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.foundation:foundation")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.11.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-service:2.11.1")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("androidx.security:security-crypto:1.1.0")
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.2.1")
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
    implementation("androidx.work:work-runtime-ktx:2.12.0")

    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.pusher:pusher-java-client:2.4.5")
    "playImplementation"("com.google.android.play:app-update:2.1.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
    testImplementation("com.squareup.okhttp3:mockwebserver:5.5.1")
}
