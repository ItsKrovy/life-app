package life.android.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import life.android.notify.BatteryExemption
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.material.icons.outlined.Widgets
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import life.android.R
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import life.android.data.LifeState
import life.android.data.LiveStatus
import life.android.data.Money
import life.android.ui.activity.ActivityScreen
import life.android.ui.components.Muted
import life.android.ui.home.HomeScreen
import life.android.ui.savings.SavingsScreen
import life.android.ui.settings.SettingsScreen
import life.android.ui.settings.LifeInboxScreen
import life.android.ui.settings.QuickCommandsScreen
import life.android.ui.setup.SetupScreen
import life.android.ui.spend.SpendScreen
import life.android.ui.theme.LifeTheme
import life.android.ui.theme.lifeColors

@Composable
fun LifeRoot(vm: LifeViewModel) {
    val dark by vm.darkTheme.collectAsStateWithLifecycle()
    LifeTheme(darkTheme = dark) {
        val state by vm.state.collectAsStateWithLifecycle()
        val toast by vm.toast.collectAsStateWithLifecycle()
        val refreshing by vm.refreshing.collectAsStateWithLifecycle()
        val tab by vm.tab.collectAsStateWithLifecycle()
        val lifecycleOwner = LocalLifecycleOwner.current

        LaunchedEffect(toast, lifecycleOwner) {
            if (toast == null) return@LaunchedEffect
            lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                delay(3_000)
                vm.dismissToast()
            }
        }

        val context = LocalContext.current
        val permission = rememberLauncherForActivityResult(
            ActivityResultContracts.RequestPermission(),
        ) { granted -> if (granted) vm.restoreFastingStatus() }
        var batteryStarted by rememberSaveable { mutableStateOf(false) }
        var batterySettled by rememberSaveable { mutableStateOf(false) }
        val batteryPrompt = rememberLauncherForActivityResult(
            ActivityResultContracts.StartActivityForResult(),
        ) { batterySettled = true }

        LaunchedEffect(Unit) {
            if (BatteryExemption.isUnrestricted(context)) {
                batterySettled = true
                return@LaunchedEffect
            }
            if (batteryStarted || batterySettled) return@LaunchedEffect
            batteryStarted = true
            runCatching { batteryPrompt.launch(BatteryExemption.requestIntent(context)) }
                .onFailure { batterySettled = true }
        }

        LaunchedEffect(state is LifeState.Ready, batterySettled) {
            if (batterySettled && state is LifeState.Ready && Build.VERSION.SDK_INT >= 33) {
                runCatching { permission.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
        }

        Box(Modifier.fillMaxSize().background(lifeColors.bg)) {
            when (val s = state) {
                LifeState.Booting -> Splash("Эхлэл…")
                LifeState.NeedsSecret, LifeState.Unlocking -> SetupScreen(s, vm::unlock, vm.prefs.baseUrl, vm::useProduction)
                is LifeState.UnlockFailed -> SetupScreen(s, vm::unlock, vm.prefs.baseUrl, vm::useProduction)
                is LifeState.Loading -> {
                    if (s.cached != null) {
                        MainShell(vm, s, s.cached, LiveStatus.Connecting, null, true, tab, refreshing, emptySet())
                    } else {
                        Splash("Зураг авалтын ачаалал…")
                    }
                }
                is LifeState.Ready -> MainShell(
                    vm, s, s.snapshot, s.live, s.lastError, s.fromCache, tab, refreshing, s.highlightedIds,
                )
                is LifeState.Failed -> {
                    if (s.cached != null) {
                        MainShell(vm, s, s.cached, LiveStatus.Offline, s.message, true, tab, refreshing, emptySet())
                    } else if (s.unauthorized) {
                        SetupScreen(LifeState.UnlockFailed("Гэмт нууц", true), vm::unlock, vm.prefs.baseUrl, vm::useProduction)
                    } else {
                        ErrorPane(s.message, vm::refresh)
                    }
                }
            }

            AnimatedVisibility(
                visible = toast != null,
                enter = slideInVertically { -it } + fadeIn(),
                exit = slideOutVertically { -it } + fadeOut(),
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(16.dp),
            ) {
                val t = toast
                if (t != null) {
                    Row(
                        Modifier
                            .clip(RoundedCornerShape(16.dp))
                            .background(lifeColors.card)
                            .clickable {
                                vm.dismissToast()
                                vm.openTab("activity")
                            }
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text("${t.category.emoji}", fontSize = 18.sp)
                        Column {
                            Text(
                                "${Money.format(t.expense.amount)} · ${t.category.label}",
                                color = lifeColors.text,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Muted(t.expense.note.ifBlank { "Шинэ зарлага" }, maxLines = 1)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MainShell(
    vm: LifeViewModel,
    state: LifeState,
    snapshot: life.android.data.MobileSnapshot,
    live: LiveStatus?,
    lastError: String?,
    fromCache: Boolean,
    tab: String,
    refreshing: Boolean,
    highlightedIds: Set<String>,
) {
    val colors = lifeColors
    val utilityItems = listOf(
        Triple("korean", "Солонгос хэл", Icons.Outlined.Translate),
        Triple("fasting", "Мацаг", Icons.Outlined.Timer),
        Triple("movies", "Кино", Icons.Outlined.Movie),
    )
    val utilityIndex = utilityItems.indexOfFirst { it.first == tab }
    val items = listOf(
        Triple("home", "Нүүр", Icons.Outlined.Home),
        Triple("spend", "Зарлага", Icons.Outlined.AccountBalanceWallet),
        Triple("activity", "Үйл ажиллагаа", Icons.Outlined.ReceiptLong),
        Triple("savings", "Хадгаламж", Icons.Outlined.Savings),
        Triple("utility", "Үйлчилгээ", Icons.Outlined.Widgets),
        Triple("settings", "Тохиргоо", Icons.Outlined.Settings),
    )
    Scaffold(
        containerColor = colors.bg,
        bottomBar = {
            NavigationBar(
                containerColor = colors.elevated,
                contentColor = colors.text,
                modifier = Modifier.navigationBarsPadding(),
            ) {
                Row(Modifier.horizontalScroll(rememberScrollState())) {
                    items.forEach { (id, label, icon) ->
                        Row(Modifier.width(80.dp)) {
                            NavigationBarItem(
                                selected = tab == id || (id == "utility" && utilityIndex >= 0) ||
                                    (id == "settings" && tab in setOf("quick-commands", "life-inbox")),
                                onClick = { vm.openTab(id) },
                                icon = { Icon(icon, label) },
                                label = { Text(label, fontSize = 11.sp) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = colors.accent,
                                    selectedTextColor = colors.accent,
                                    indicatorColor = colors.accentDim,
                                    unselectedIconColor = colors.muted,
                                    unselectedTextColor = colors.muted,
                                ),
                            )
                        }
                    }
                }
            }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (utilityIndex >= 0) {
                Text(
                    "Үйлчилгээ",
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp),
                    color = colors.text,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold,
                )
                TabRow(
                    selectedTabIndex = utilityIndex,
                    containerColor = colors.bg,
                    contentColor = colors.accent,
                ) {
                    utilityItems.forEachIndexed { index, (id, label, icon) ->
                        Tab(
                            selected = utilityIndex == index,
                            onClick = { vm.openTab(id) },
                            text = { Text(label) },
                            icon = { Icon(icon, contentDescription = null) },
                            selectedContentColor = colors.accent,
                            unselectedContentColor = colors.muted,
                        )
                    }
                }
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                when (tab) {
                    "home" -> HomeScreen(
                        snapshot, live, lastError, refreshing,
                        fromCache, vm::refresh,
                        onOpenFasting = { vm.openTab("fasting") },
                        onOpenSpend = { vm.openTab("spend") },
                        onOpenSavings = { vm.openTab("savings") },
                        onOpenActivity = { vm.openTab("activity") },
                    )
                    "spend" -> {
                        val emailPending by vm.emailPending.collectAsStateWithLifecycle()
                        val emailMessage by vm.emailMessage.collectAsStateWithLifecycle()
                        val openSteamWishlist by vm.openSteamWishlist.collectAsStateWithLifecycle()
                        SpendScreen(snapshot, refreshing, vm::refresh,
                            onOpenActivity = { vm.openTab("activity") },
                            emailPending = emailPending, emailMessage = emailMessage,
                            emailHasRequest = vm.emailHasRequest, onEmailOverview = vm::emailOverview,
                            baseUrl = vm.prefs.baseUrl,
                            openSteamWishlist = openSteamWishlist, onWishlistOpened = vm::steamWishlistOpened)
                    }
                    "activity" -> ActivityScreen(
                        snapshot, highlightedIds, refreshing, vm::refresh, vm::clearHighlights, vm.prefs.baseUrl,
                    )
                    "savings" -> SavingsScreen(snapshot, refreshing, vm::refresh, vm.prefs.baseUrl)
                    "korean" -> life.android.korean.KoreanScreen(vm)
                    "fasting" -> life.android.fasting.FastingScreen(vm)
                    "movies" -> life.android.movies.MoviesScreen(vm)
                    "quick-commands" -> QuickCommandsScreen(vm)
                    "life-inbox" -> LifeInboxScreen(vm)
                    "settings" -> {
                        val darkTheme by vm.darkTheme.collectAsStateWithLifecycle()
                        SettingsScreen(vm, state, darkTheme)
                    }
                }
            }
        }
    }
}

@Composable
private fun Splash(message: String) {
    val colors = lifeColors
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Image(
                painterResource(R.drawable.brand_photo),
                contentDescription = "Миний хувийн орон зайн лого",
                modifier = Modifier.size(92.dp).clip(RoundedCornerShape(24.dp)),
            )
            Spacer(Modifier.height(20.dp))
            CircularProgressIndicator(color = colors.accent, modifier = Modifier.size(36.dp), strokeWidth = 3.dp)
            Spacer(Modifier.height(16.dp))
            Text("Миний хувийн орон зай", color = colors.text, fontWeight = FontWeight.Bold, fontSize = 22.sp, textAlign = TextAlign.Center)
            Spacer(Modifier.height(4.dp))
            Muted(message)
        }
    }
}

@Composable
private fun ErrorPane(message: String, onRetry: () -> Unit) {
    val colors = lifeColors
    Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Миний хувийн орон зайг ачаалаж чадахгүй байна", color = colors.text, fontWeight = FontWeight.Bold, fontSize = 22.sp, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Muted(message)
            Spacer(Modifier.height(18.dp))
            Button(
                onClick = onRetry,
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accentStrong,
                    contentColor = androidx.compose.ui.graphics.Color.White,
                ),
            ) {
                Icon(Icons.Outlined.Refresh, null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                Text("Дахин оролдох")
            }
        }
    }
}
