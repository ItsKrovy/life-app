plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.3.21"
}

android {
    namespace = "life.security.stage"
    compileSdk = 36

    defaultConfig {
        applicationId = "life.android.security.staging"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1-staging"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    buildTypes {
        release { isMinifyEnabled = false }
    }
    sourceSets["main"].java.srcDir("../kotlin/src/main/kotlin")
    sourceSets["main"].java.srcDir("../android-common/src/main/kotlin")
    sourceSets["main"].java.exclude("**/Vectors.kt")
    sourceSets["main"].jniLibs.srcDir(layout.buildDirectory.dir("staging-jni"))
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1,versions/9/OSGI-INF/MANIFEST.MF}" }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.10.0")
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.2.1")
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
}
