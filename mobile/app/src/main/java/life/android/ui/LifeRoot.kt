package life.android.ui

import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import life.android.security.VaultSettings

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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.AccountBalance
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import life.android.ui.loans.LoansScreen
import life.android.ui.savings.SavingsScreen
import life.android.ui.settings.AppUpdatePrompt
import life.android.ui.settings.SettingsScreen
import life.android.ui.settings.LifeInboxScreen
import life.android.ui.settings.QuickCommandsScreen
import life.android.ui.setup.SetupScreen
import life.android.ui.setup.OnboardingScreen
import life.android.ui.settings.PermissionWarnings
import life.android.ui.spend.SpendScreen
import life.android.ui.theme.LifeTheme
import life.android.ui.theme.lifeColors

@Composable
fun LifeRoot(vm: LifeViewModel) {
    AppUpdatePrompt(vm.updates)
    val dark by vm.darkTheme.collectAsStateWithLifecycle()
    LifeTheme(darkTheme = dark) {
        val state by vm.state.collectAsStateWithLifecycle()
        if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
            PrivateWorkspace(vm, dark)
            return@LifeTheme
        }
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

        val onboarding by vm.onboarding.collectAsStateWithLifecycle()
        val urlError by vm.authError.collectAsStateWithLifecycle()
        val step = onboarding.step
        LaunchedEffect(state is LifeState.Ready) {
            if (state is LifeState.Ready) vm.refreshPermissions()
        }

        Box(Modifier.fillMaxSize().background(lifeColors.bg)) {
            when (val s = state) {
                LifeState.Booting -> Splash("Эхлэл…")
                LifeState.NeedsSecret, LifeState.Unlocking -> SetupScreen(s, vm::unlock, vm.prefs.baseUrl, urlError, step != null)
                is LifeState.UnlockFailed -> SetupScreen(s, vm::unlock, vm.prefs.baseUrl, urlError, step != null)
                is LifeState.Loading -> {
                    if (s.cached != null) {
                        MainShell(vm, s, s.cached, LiveStatus.Connecting, null, true, tab, refreshing, emptySet())
                    } else {
                        Splash("Зураг авалтын ачаалал…")
                    }
                }
                is LifeState.Ready -> if (step != null) {
                    OnboardingScreen(vm, s, step, onboarding.skipped)
                } else {
                    MainShell(vm, s, s.snapshot, s.live, s.lastError, s.fromCache, tab, refreshing, s.highlightedIds)
                }
                is LifeState.Failed -> {
                    if (s.cached != null) {
                        MainShell(vm, s, s.cached, LiveStatus.Offline, s.message, true, tab, refreshing, emptySet())
                    } else if (s.unauthorized) {
                        SetupScreen(LifeState.UnlockFailed("Гэмт нууц", true), vm::unlock, vm.prefs.baseUrl, urlError, step != null)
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
private fun PrivateWorkspace(vm: LifeViewModel, dark: Boolean) {
    val unlocked by vm.security.vaultUnlocked.collectAsStateWithLifecycle()
    val resuming by vm.security.resumingVault.collectAsStateWithLifecycle()
    val dashboard by vm.security.dashboard.collectAsStateWithLifecycle()
    val refreshing by vm.security.loadingDashboard.collectAsStateWithLifecycle()
    val tab by vm.tab.collectAsStateWithLifecycle()
    androidx.lifecycle.compose.LifecycleResumeEffect(vm.security) {
        onPauseOrDispose { vm.security.pauseVault() }
    }
    LaunchedEffect(unlocked, resuming) { if (!unlocked && !resuming) vm.openTab("home") }
    val ready = dashboard as? LifeState.Ready
    if (unlocked && ready != null) {
        MainShell(vm, ready, ready.snapshot, ready.live, ready.lastError, false,
            tab.takeIf { it in setOf("spend", "activity", "savings", "loans", "settings") } ?: "home",
            refreshing, emptySet())
    } else {
        androidx.compose.material3.Surface(Modifier.fillMaxSize().safeDrawingPadding()) {
            if (resuming || (unlocked && dashboard !is LifeState.Failed)) {
                Splash("Тоймыг ачаалж байна…")
            } else {
                Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
                ) {
                    Image(painterResource(R.drawable.brand_photo), null, Modifier.size(76.dp).clip(RoundedCornerShape(18.dp)))
                    Text("Миний хувийн орон зай", color = lifeColors.text, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                    val failure = dashboard as? LifeState.Failed
                    if (failure != null) {
                        Muted(failure.message)
                        Button(onClick = vm::refresh, enabled = !refreshing) { Text("Дахин оролдох") }
                    }
                    VaultSettings(vm.security, vm.prefs)
                    androidx.compose.material3.TextButton(onClick = vm::clearSecret) { Text("Бүртгэлээс гарах") }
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
    val items = listOf(
        Triple("home", "Нүүр", Icons.Outlined.Home),
        Triple("spend", "Зарлага", Icons.Outlined.AccountBalanceWallet),
        Triple("activity", "Үйл ажиллагаа", Icons.Outlined.ReceiptLong),
        Triple("savings", "Хадгаламж", Icons.Outlined.Savings),
        Triple("loans", "Зээл", Icons.Outlined.AccountBalance),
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
                items.forEach { (id, label, icon) ->
                    NavigationBarItem(
                        selected = tab == id || (id == "settings" && tab in setOf("quick-commands", "life-inbox")),
                        onClick = { vm.openTab(id) },
                        icon = { Icon(icon, contentDescription = null) },
                        label = { Text(label, fontSize = 11.sp, textAlign = TextAlign.Center) },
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
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (tab == "home" && !life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) { PermissionWarnings(vm) }
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                when (tab) {
                    "home" -> HomeScreen(
                        snapshot, live, lastError, refreshing,
                        fromCache, vm::refresh,
                        onOpenSpend = { vm.openTab("spend") },
                        onOpenSavings = { vm.openTab("savings") },
                        onOpenLoans = { vm.openTab("loans") },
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
                    "loans" -> LoansScreen(snapshot, refreshing, vm::refresh, vm.prefs.baseUrl)
                    "savings" -> SavingsScreen(snapshot, refreshing, vm::refresh, vm.prefs.baseUrl)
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
