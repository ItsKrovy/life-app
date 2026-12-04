package life.security.stage

import android.content.Context
import life.security.AndroidRefreshStore

internal fun RefreshStore(context: Context) =
    AndroidRefreshStore(context, "life.android.security.staging", legacyStaging = true)
