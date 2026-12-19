plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
}

android {
  namespace = "net.personascan.guard"
  compileSdk = 35

  defaultConfig {
    applicationId = "net.personascan.guard.debug"
    minSdk = 26
    targetSdk = 35
    versionCode = 1
    versionName = "0.1.0-debug"
  }

  buildTypes {
    debug {
      isDebuggable = true
      isMinifyEnabled = false
      applicationIdSuffix = ""
      versionNameSuffix = ""
    }
    release {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(
        getDefaultProguardFile("proguard-android-optimize.txt"),
        "proguard-rules.pro",
      )
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  kotlinOptions {
    jvmTarget = "17"
  }
}

dependencies {
  implementation("androidx.appcompat:appcompat:1.7.0")
  implementation("androidx.core:core-ktx:1.15.0")
  implementation("androidx.webkit:webkit:1.12.1")
}
