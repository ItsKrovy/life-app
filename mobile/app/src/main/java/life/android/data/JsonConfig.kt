package life.android.data

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json

@OptIn(ExperimentalSerializationApi::class)
val LifeJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    explicitNulls = false
    encodeDefaults = true
}

const val SNAPSHOT_VERSION = 1
const val DEFAULT_BASE_URL = "https://glpzghoo.vercel.app"
const val LOCAL_EMULATOR_URL = "http://10.0.2.2:3000"
