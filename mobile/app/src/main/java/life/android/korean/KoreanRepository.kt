package life.android.korean

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import life.android.data.PrefsStore
import life.android.data.SecretStore
import java.util.UUID

data class KoreanState(val dashboard: KoreanDashboard? = null, val activity: KoreanActivity? = null, val history: List<KoreanActivity> = emptyList(), val answers: Map<String, String> = emptyMap(), val busy: Boolean = false, val error: String? = null, val conflict: Boolean = false, val saved: String = "", val export: String? = null)
class KoreanRepository(private val api: KoreanApi, private val secrets: SecretStore, private val prefs: PrefsStore, val cache: KoreanCache, private val reminders: KoreanReminders) {
    private val mutable = MutableStateFlow(KoreanState(dashboard=cache.dashboard(),saved="Last synced learning state; refresh before official actions."))
    val state = mutable.asStateFlow()
    private val lock = Mutex()
    @Volatile private var epoch = 0
    private suspend fun call(op: KoreanOperation): KoreanResult = withContext(Dispatchers.IO) {
        val secret = secrets.get() ?: return@withContext KoreanResult(false, error = "Sign in to access learning.", status = 401)
        api.operation(prefs.baseUrl, secret, op)
    }
    private fun apply(raw: KoreanActivity) {
        val a=raw.copy(readOnly=raw.readOnly || runCatching { !java.time.Instant.now().isBefore(java.time.Instant.parse(raw.expiresAt)) }.getOrDefault(false))
        val d = mutable.value.dashboard
        val local = d?.let { cache.draft(it, a) }
        val differs = local != null && local.answers != a.draft.answers && !a.readOnly
        if (d != null && a.kind in listOf("daily", "weekly")) {
            val updated = if (a.kind == "daily") d.copy(daily = a) else d.copy(weekly = a)
            cache.saveDashboard(updated)
            mutable.value = mutable.value.copy(dashboard = updated)
            reminders.reconcile(updated)
        }
        mutable.value = mutable.value.copy(activity = a, answers = if (differs) local!!.answers else a.draft.answers,
            conflict = differs && local!!.revision != a.revision, saved = if (differs) "Saved on this device; save to sync." else "Draft saved on server.")
        if (a.readOnly) cache.removeDraft(a.id)
    }
    suspend fun refresh(section: String? = null) = lock.withLock {
        val ticket = epoch
        val selected = section ?: mutable.value.activity?.kind?.takeIf { it in listOf("daily", "weekly") } ?: "daily"
        if(mutable.value.activity==null) {
            val cached=when(selected){"daily"->mutable.value.dashboard?.daily;"weekly"->mutable.value.dashboard?.weekly;else->null}
            if(cached!=null && cached.status!="locked") apply(cached)
        }
        mutable.value = mutable.value.copy(busy = true, error = null)
        val result = call(KoreanOperation("dashboard"))
        if (ticket != epoch) return@withLock
        if (!result.ok || result.dashboard == null) {
            if (result.status == 401) clear()
            mutable.value = mutable.value.copy(busy = false, error = result.error ?: "Learning unavailable.")
            return@withLock
        }
        val d = result.dashboard
        val old = mutable.value.dashboard
        if (old != null && (old.ownerId != d.ownerId || old.generation != d.generation)) mutable.value = KoreanState()
        cache.saveDashboard(d)
        mutable.value = mutable.value.copy(dashboard = d)
        reminders.reconcile(d)
        reminders.syncReceipts { receipt -> call(receipt).ok }
        val a = when (selected) { "daily" -> d.daily; "weekly" -> d.weekly; else -> null }
        if (a != null && a.status != "locked") {
            val r = call(KoreanOperation("activity", activityId = a.id))
            if(ticket!=epoch)return@withLock
            if (r.ok && r.activity != null) apply(r.activity) else mutable.value = mutable.value.copy(error = r.error)
        } else if (selected in listOf("daily", "weekly")) mutable.value = mutable.value.copy(activity = null, answers = emptyMap(), conflict = false)
        if (selected == "history") {
            val r = call(KoreanOperation("history"))
            if(ticket!=epoch)return@withLock
            if (r.ok) mutable.value = mutable.value.copy(history = r.history.orEmpty()) else mutable.value = mutable.value.copy(error = r.error)
        }
        mutable.value = mutable.value.copy(busy = false)
    }
    suspend fun operation(op: KoreanOperation, saveFirst: Boolean = false) = lock.withLock {
        val ticket = epoch
        mutable.value = mutable.value.copy(busy = true, error = null)
        var request = if(op.action=="settings") op.copy(deviceId=reminders.deviceId()) else op
        val a = mutable.value.activity
        if (saveFirst && a != null && mutable.value.conflict) { mutable.value = mutable.value.copy(busy = false, error = "Choose a draft before continuing."); return@withLock }
        if (saveFirst && a != null && mutable.value.answers != a.draft.answers) {
            val saved = call(KoreanOperation("draft", activityId = a.id, revision = a.revision, answers = mutable.value.answers))
            if (!saved.ok) { handleFailure(saved, a.id); return@withLock }
            request = op.copy(revision = saved.activity!!.revision)
            cache.removeDraft(a.id)
        }
        val result = call(request)
        if (ticket != epoch) return@withLock
        if (!result.ok) { handleFailure(result, op.activityId); return@withLock }
        result.activity?.let { cache.removeDraft(it.id); apply(it) }
        result.dashboard?.let { cache.saveDashboard(it); mutable.value = mutable.value.copy(dashboard = it); reminders.reconcile(it) }
        result.history?.let { mutable.value = mutable.value.copy(history = it) }
        if (op.action == "delete") { cache.clear(); reminders.clear(); mutable.value = KoreanState(dashboard = result.dashboard) }
        mutable.value = mutable.value.copy(busy = false, export = result.export)
    }
    private suspend fun handleFailure(result: KoreanResult, id: String?) {
        if (result.status == 401) clear()
        if (id != null) { val current = call(KoreanOperation("activity", activityId = id)); current.activity?.let { apply(it) } }
        mutable.value = mutable.value.copy(busy = false, error = result.error ?: "Unable to save. Your local draft is preserved.")
    }
    fun edit(id: String, value: String) {
        val s = mutable.value; val answers = s.answers + (id to value.take(2000))
        mutable.value = s.copy(answers = answers, saved = "Saved on this device; save to sync.")
        if (s.dashboard != null && s.activity != null) runCatching { cache.saveDraft(s.dashboard, s.activity, answers) }
    }
    fun resolve(local: Boolean) {
        val s = mutable.value; val a = s.activity ?: return; val d = s.dashboard ?: return
        if (local) cache.saveDraft(d, a, s.answers) else cache.removeDraft(a.id)
        mutable.value = s.copy(conflict = false, answers = if (local) s.answers else a.draft.answers, saved = if (local) "Local draft selected; save to replace server draft." else "Using server draft.")
    }
    fun chooseActivity() = selectSection(null)
    fun selectSection(section: String?) {
        epoch++
        mutable.value = mutable.value.copy(activity = null, answers = emptyMap(), conflict = false, busy = false)
        val cached = when (section) { "daily" -> mutable.value.dashboard?.daily; "weekly" -> mutable.value.dashboard?.weekly; else -> null }
        if (cached != null && cached.status != "locked") apply(cached)
    }
    fun clearExport() { mutable.value = mutable.value.copy(export = null) }
    fun clear() { epoch++; cache.clear(); reminders.clear(); mutable.value = KoreanState() }
    fun requestKey(): String = UUID.randomUUID().toString()
}
