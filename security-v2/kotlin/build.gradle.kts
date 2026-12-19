plugins {
    kotlin("jvm") version "2.5.0"
    application
}

repositories {
    mavenCentral()
}

dependencies {
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
}

application {
    mainClass.set("life.securitylab.VectorsKt")
}

kotlin.sourceSets.named("main") { kotlin.srcDir("src/jvm/kotlin") }
