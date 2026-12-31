using System.Net;
using System.Text.Json;
using System.Threading.Channels;
using Life.Core;
using desktop_v2.ViewModels;
using Velopack;

VelopackApp.Build().SetAutoApplyOnStartup(false).Run();
if (args is ["--update-smoke-restarted", var restartMarker])
{
    File.WriteAllText(restartMarker, typeof(UpdateSmoke).Assembly.GetName().Version!.ToString());
    return;
}
if (args is ["--update-smoke", var feedPath, var markerPath])
{
    using var context = new TestContext();
    context.Run(() => UpdateSmoke.RunAsync(feedPath, markerPath));
    return;
}

TestSchedule();
TestSpendBalance();
TestBillCycle();
TestHourlyBills();
TestLoans();
TestSalaryAndSavings();
TestRealtimePayload();
TestIssuerDevices();
foreach (var path in new[] { "me", "device/resume/start", "device/resume/finish" })
    Check(!new desktop_v2.Windows.AuthorityRejected(path, "authentication_failed").RejectsRenewal,
        $"A rejected {path} must preserve the saved Windows renewal credential.");
foreach (var path in new[] { "session/refresh", "device/trust" })
    Check(new desktop_v2.Windows.AuthorityRejected(path, "authentication_failed").RejectsRenewal &&
          !new desktop_v2.Windows.AuthorityRejected(path, "not_found").RejectsRenewal,
        $"Only a definitive rejection of the refresh grant at {path} ends renewal.");
Check(WorkspaceRoute.Resolve("/spend/expenses") == WorkspacePage.Transactions &&
      WorkspaceRoute.Resolve("/finance/") == WorkspacePage.Spend && WorkspaceRoute.Resolve("/savings/plan") == WorkspacePage.Savings &&
      WorkspaceRoute.Resolve("/status") == WorkspacePage.Heater && WorkspaceRoute.Resolve("/unsupported") is null,
    "Legacy Life routes resolve to the intended native workspace pages.");
Check(WorkspaceRoute.All.All(route => route.Group != "Хувийн") &&
      WorkspaceRoute.All.Count(route => route.Group == "Хэрэгслүүд" &&
          route.Page is WorkspacePage.Steam or WorkspacePage.GoldHeads) == 2,
    "The two game shortcuts remain available under Tools.");
await TestGoldHeads();
await TestAuthenticatedHttp();
TestBankRefund();
using (var context = new TestContext())
    context.Run(async () =>
    {
        await TestSync();
        await TestElectricityReminder();
        await TestWorkspaceCache();
        await TestTransactionCategory();
        await TestBankRefundRows();
        await TestHeaterEditor();
        await TestRemoteShutdown();
    });
Console.WriteLine("All Life for Windows fixtures passed.");

static void Check(bool condition, string detail)
{
    if (!condition)
        throw new InvalidOperationException(detail);
}

static void TestIssuerDevices()
{
    var pc = Guid.NewGuid();
    var phone = Guid.NewGuid();
    var entries = JsonSerializer.SerializeToElement(new object[]
    {
        new { current = true, platform = "web", id = Guid.NewGuid() },
        new { current = false, platform = "android", id = phone, enrolled_at = "2026-01-01T18:10:00Z", state = "active", trusted = true },
        new { current = false, platform = "windows", id = pc, enrolled_at = "2026-01-01T18:00:00Z", state = "idle", trusted = true },
        new { current = false, platform = "tauri", id = Guid.NewGuid(), enrolled_at = "2026-01-01T18:15:00Z", state = "expired" },
        new { current = false, platform = "web", id = Guid.NewGuid(), enrolled_at = "2026-01-01T18:20:00Z" }
    });
    var rows = IssuerDevice.Read(entries, pc);
    Check(rows.Length == 4 && rows[0].ThisPc && rows[0].Id == pc && rows[0].Trusted && rows[0].State == "idle",
        "The management session is hidden and this Windows installation is identified separately.");
    Check(rows[1].Id == phone && !rows[1].ThisPc && rows[1].Detail.Contains("2026.01.02 02:10") &&
        rows[1].Confirmation.Contains(rows[1].Title) && rows[1].Action == "Эрх цуцлах",
        "The visible revoke action identifies the target and uses Ulaanbaatar time.");
    Check(rows[2].Status == "Төлөв тодорхойгүй" && rows[3].Action == "Жагсаалтаас хасах",
        "Old responses must not imply activity and expired sessions are distinguished.");
}

static void TestSchedule()
{
    var schedule = new HeaterSchedule
    {
        Periods = [new("23:30", "00:30"), new("00:15", "00:45")],
    };
    var at = DateTimeOffset.Parse("2026-10-11T16:30:00Z");
    Check(schedule.At(at).On, "The overlapping overnight periods must remain on at 00:30 Ulaanbaatar.");
    Check(!schedule.At(at.AddMinutes(15)).On, "The last range ends at 00:45.");
    var repeat = new HeaterSchedule { Mode = "repeat", StartsAt = at };
    Check(!repeat.At(at.AddTicks(-1)).On && repeat.At(at).On, "Repeating cycles begin at the absolute start.");
    Check(repeat.At(at.AddMinutes(30).AddTicks(-1)).On && !repeat.At(at.AddMinutes(30)).On, "A cycle's on edge is exclusive.");
    Check(repeat.At(at.AddMinutes(180)).On, "Repeating cycles recur.");
    Check(!(schedule with { Enabled = false }).At(at).Active, "A paused schedule is inactive.");
}

static void TestSpendBalance()
{
    var spend = JsonSerializer.Deserialize<Spend>("""
        { "balanceComparison": { "basis": "bank", "currentBalance": 120001.50, "currentObservedOn": "2026-10-11" },
          "survival": { "status": "active", "remaining": 120001.50, "daysLeft": 6, "dailySurvival": 20000.25 } }
        """, LifeJson.Options)!;
    Check(spend.HasBankBalance && spend.DisplayBalance == 120001.50m && spend.DailyAllowance == 20000.25m,
        "All balance cards use the same SMS receipt and the server's daily allowance, including cents.");
    var held = spend with { Survival = spend.Survival! with { Remaining = 90001.50m, DailySurvival = 15000.25m } };
    Check(held.DisplayBalance == spend.DisplayBalance && held.DailyAllowance == 15000.25m,
        "A hold changes the daily plan without changing the bank receipt.");
    var manual = held with { BalanceComparison = null };
    Check(!manual.HasBankBalance && manual.DisplayBalance == 90001.50m,
        "Without a bank receipt the active manual cycle supplies the balance.");
    Check((spend with { Survival = spend.Survival! with { Status = "awaiting_balance" } }).DailyAllowance is null,
        "A closed window cannot offer a stale daily allowance.");
    var cycle = JsonSerializer.Deserialize<Survival>("""
        { "status": "active", "remaining": 26500, "spentThisCycle": 0, "spendable": 460000,
          "usage": { "spent": 190000, "savings": 100000, "loanPayments": 143500, "bills": 0,
                     "used": 433500, "total": 460000, "percent": 94 } }
        """, LifeJson.Options)!;
    static string Format(decimal? value) => FormattableString.Invariant($"{value:0.##}");
    var allocated = JsonSerializer.Deserialize<Spend>("""
        { "dailyLimit": 66666, "recoveryDays": 0,
          "survival": { "status": "active", "remaining": 1900000, "daysLeft": 28, "dailySurvival": 67857.142857,
            "usage": { "spent": 100000, "savings": 500000, "loanPayments": 500000, "bills": 0,
                       "used": 1100000, "total": 3000000, "percent": 37 } } }
        """, LifeJson.Options)!;
    var progress = CycleProgressRow.Create(allocated.Survival, Format, allocated.RecoveryDays)!;
    Check(allocated.DailyAllowance == 66666 && allocated.DisplayBalance == 1900000 && progress.Percent == 37 &&
          progress.Detail.Contains("Төсвийн хэтрэлтгүй") && progress.Detail.Contains("Зарцуулсан 100000"),
        "The cycle limit and recovery use the adjusted plan while usage includes both transfers.");
    Check(CycleProgressRow.Create(allocated.Survival, Format, 2)!.Detail.Contains("2 хоног") &&
          (allocated with { DailyLimit = 0 }).DailyAllowance == 0 &&
          (allocated with { Survival = allocated.Survival! with { Status = "awaiting_balance" } }).DailyAllowance is null,
        "Show genuine recovery days, respect a zero cap, and hide stale limits after the cycle closes.");
    var row = CycleProgressRow.Create(cycle, Format)!;
    Check(row.Percent == 94 && row.Summary.Contains("433500") && row.Summary.Contains("460000") &&
          row.Summary.Contains("26500") && row.Detail.Contains("Зарцуулсан 190000") &&
          row.Detail.Contains("Хуримтлал 100000") && row.Detail.Contains("Зээлийн төлөлт 143500") &&
          !row.Detail.Contains("Төлбөр"),
        "Both dashboards show the server's cash usage and separate transfers from everyday spending.");
    Check(CycleProgressRow.Create(spend.Survival, Format) is null &&
          CycleProgressRow.Create(cycle with { Status = "awaiting_balance" }, Format) is null &&
          CycleProgressRow.Create(cycle with { Usage = cycle.Usage! with { Percent = null } }, Format) is null,
        "Older snapshots, inactive cycles and empty budgets cannot show a stale percentage.");
}

static void TestBillCycle()
{
    var spend = JsonSerializer.Deserialize<Spend>("""
        { "survival": { "status": "active", "remaining": 50000, "endDate": "2026-11-30" } }
        """, LifeJson.Options)!;
    var survival = spend.Survival!;
    var fields = new BillFields("Internet", 50000m, "MNT", "Other", "monthly", new(2026, 11, 30), false, false, "", "");
    BillRow Row(string due, Survival cycle, bool paused = false, bool editable = true) =>
        new(fields.Name, "Сар бүр", "50,000 ₮", due, cycle.BillCycleEnd, editable ? new("bill", paused, fields, due) : null);

    Check(Row("2026-11-30", survival).CanRecordPayment && Row("2026-11-20", survival).CanRecordPayment,
        "Bills on the cycle boundary and overdue bills can still be linked to expenses.");
    var next = Row("2026-12-01", survival);
    Check(next.IsNextCycle && !next.CanRecordPayment && next.CanEdit,
        "The next unpaid occurrence controls whether an editable bill can be marked, even when the original due date is earlier.");
    Check(!Row("2026-12-01", survival with { Status = "awaiting_balance" }).CanRecordPayment,
        "Next cycle bills stay locked until the next cycle is set up.");
    Check(Row("2026-12-01", survival with { EndDate = new(2026, 12, 31) }).CanRecordPayment,
        "A bill becomes eligible after the cycle rolls forward.");
    Check(Row("2026-12-01", survival with { EndDate = null }).CanRecordPayment &&
          Row("2026-12-01", survival with { Status = "daily_only" }).CanRecordPayment,
        "A missing or unconfigured cycle preserves payment availability.");
    Check(!Row("2026-11-30", survival, paused: true).CanRecordPayment &&
          !Row("2026-11-30", survival, editable: false).CanRecordPayment,
        "Paused and read-only bills cannot be marked.");

    var schedule = JsonSerializer.Deserialize<Bill>("""
        { "id": "bill", "name": "Internet", "amount": 94400, "nextDue": "2027-01-06", "frequency": "monthly",
          "periodStart": "2026-12-30", "periodEnd": "2027-01-06", "originalAmount": 118000, "originalCurrency": "MNT",
          "discount": { "percent": 20, "startsOn": "2026-12-04", "endsOn": "2027-02-04" } }
        """, LifeJson.Options)!;
    var discounted = Row(schedule.NextDue, survival) with { Schedule = schedule };
    Check(discounted.ServicePeriod == "26/12/30 - 27/01/06" &&
          discounted.DiscountNote == "20% хямдралтай · үндсэн үнэ = 118,000MNT",
        "Bill rows use the supplied service dates and grouped original price.");
    Check((Row("2027-02-04", survival) with { Schedule = schedule }).DiscountNote ==
          "Хямдрал 2 сарын 4 нд дууссан · үндсэн үнэ сэргээгдсэн" && next.ServicePeriod == "" && next.DiscountNote == "",
        "Bill rows label a restored price and allow older snapshots without service dates or discount metadata.");

    var deadline = Row("2026-12-20", survival) with { Today = new(2026, 12, 15) };
    Check(deadline.DisplayDate == "2026/12/20" &&
          deadline.Deadline == "Эцсийн хугацаа 5 хоногийн дараа",
        "Upcoming bills show a compact date and the number of days left.");
    Check(Row("2027-01-05", survival).DisplayDate == "2027/1/5" &&
          Row("2026-11-09", survival, paused: true).DisplayDate == "2026/11/9" &&
          Row("unknown", survival).DisplayDate == "unknown",
        "Due dates omit leading zeros, including paused bills, and preserve unrecognized text.");
    var legacyDiscount = JsonSerializer.Deserialize<BillDiscount>("""{"endsOn":"2026-12-20"}""", LifeJson.Options);
    Check((deadline with { Schedule = schedule with { Discount = legacyDiscount } }).DiscountNote ==
          "Хямдрал 12 сарын 20 нд дууссан · үндсэн үнэ сэргээгдсэн" &&
          (deadline with { Schedule = schedule with { Discount = new(EndsOn: new(2026, 12, 21)) } }).DiscountNote == "",
        "Older bill snapshots with an end date alone can still show the expiry.");
}

static void TestHourlyBills()
{
    var bills = JsonSerializer.Deserialize<Bills>("""
        { "hourlyForecasts": [{ "id": "compute", "name": "Compute", "amount": 12.5, "currency": "USD",
            "nextDue": "2027-01-05", "estimatedAt": "2027-01-04T17:30:00.000Z" }],
          "editing": { "items": [], "categories": ["Other"], "currencies": ["USD"], "hourlyItems": [
            { "id": "compute", "paused": false,
              "projectedCredit": { "balance": "1.24", "observedAt": "2027-01-04T16:30:00.000Z" }, "fields": {
              "name": "Compute", "frequency": "hourly", "amount": 12.5, "currency": "USD", "category": "Other",
              "nextDue": "2027-01-05", "essential": true, "notes": "", "remarks": "", "autopay": false,
              "hourlyCredit": { "rate": "0.123456789012", "balance": "1.20", "threshold": "1",
                "observedAt": "2027-01-04T15:30:00.000Z" } } }
          ] } }
        """, LifeJson.Options)!;
    static BillRow[] Rows(Bills snapshot) =>
        BillRow.HourlyRows(snapshot, new(2027, 1, 4), (_, currency) => currency).ToArray();
    var row = Rows(bills).Single();
    Check(row.CanEdit && !row.CanRecordPayment && row.IsNextCycle && row.Amount == "USD" &&
          row.Date == "2027-01-05" && row.DisplayDate == "2027/1/5" && row.Detail.Contains("01:30"),
        "An older server can provide an editable forecast without supporting payments.");
    var item = row.Editable!;
    Check(item.ProjectedCredit?.Balance == "1.24" && item.Fields.HourlyCredit?.Balance == "1.20",
        "The projected balance is separate from the last manual observation.");
    var payable = bills with { Editing = bills.Editing! with { HourlyItems = [item with { PaymentDue = row.Date }] } };
    Check(Rows(payable).Single() is { CanRecordPayment: true, IsNextCycle: true, IsHourly: true },
        "An expense can be linked even if the balance already projects a refill in the next cycle.");
    Check(Rows(payable with { HourlyForecasts = [] }).Single() is
        { CanEdit: true, CanRecordPayment: true, DisplayDate: "—", IsNextCycle: false },
        "A paid hourly bill awaiting a balance remains editable without advertising a stale deadline.");
    var fields = item.Fields;
    var change = new BillChange("fixture-operation", item.Id, fields, fields with { Essential = false });
    var payload = JsonSerializer.SerializeToElement(change, LifeJson.Options);
    Check(payload.GetProperty("expected").GetProperty("hourlyCredit").GetProperty("rate").GetString() == "0.123456789012" &&
          payload.GetProperty("bill").GetProperty("hourlyCredit").GetProperty("observedAt").GetString() == "2027-01-04T15:30:00.000Z",
        "Editing metadata preserves decimal strings and the exact UTC observation timestamp.");
    Check(!Rows(bills with { Editing = bills.Editing! with { HourlyItems = null } }).Single().CanEdit &&
          !Rows(bills with { Editing = null }).Single().CanEdit,
        "Older and read-only snapshots retain the hourly forecast without editing.");
    var paused = Rows(bills with { HourlyForecasts = [], Editing = bills.Editing! with {
        HourlyItems = [item with { Paused = true, PaymentDue = row.Date }] } }).Single();
    Check(paused.IsPaused && paused.CanEdit && !paused.CanRecordPayment,
        "Paused hourly bills can be edited without an active forecast.");
}

static void TestSalaryAndSavings()
{
    Check(SalaryDraft.ValidMonth("2026-12") && !SalaryDraft.ValidMonth("2026-13") &&
        !SalaryDraft.ValidMonth("2026-2") && !SalaryDraft.ValidMonth("0999-05"), "Require a valid salary month.");
    Check(SalaryDraft.TryAmount("0", out _) && !SalaryDraft.TryAmount("-1", out _) &&
        SalaryDraft.TryAmount(44.25m.ToString(), out var amount) && amount == 44.25m &&
        !SalaryDraft.TryAmount(44.251m.ToString(), out _), "Accept salary and receipt amounts with cent precision.");
    var logs = JsonSerializer.Deserialize<SalaryLog>("""
        {"entries":[{"id":"fixture","month":"2026-11","grossUsd":50,"estimatedUsd":32.5,"estimatedMnt":null,
        "receivedMnt":0}],"version":{"generation":"test","revision":2},"canEdit":true}
        """, LifeJson.Options)!;
    Check(logs is { CanEdit: true, Version.Revision: 2 } && logs.Entries!.Single() is { EstimatedMnt: null, ReceivedMnt: 0 },
        "Missing exchange rates must not discard the snapshot or unlock zero receipts.");
    var savings = JsonSerializer.Deserialize<Savings>("""
        {"accountNumber":" 001  23 ","goals":{"accounts":[{"id":"emergency-fund","name":"Same","accountNumber":" 004 "},
         {"id":"other","name":"Same","accountNumber":"  "}],"archivedAccounts":[{"id":"old","accountNumber":"005"}]}}
        """, LifeJson.Options)!;
    Check(savings.NumberFor("retirement") == "001 23" && savings.NumberFor("emergency-fund") == "004" &&
        savings.NumberFor("old") == "005" && savings.NumberFor("other") is null && savings.NumberFor("gone") is null,
        "Resolve current savings numbers by account ID, retaining leading zeroes and omitting absent values.");
}

static void TestLoans()
{
    var spend = JsonSerializer.Deserialize<Spend>("""
        {"loans":{"all":[
            {"id":"open","note":"Loan","amount":100.25,"dueDate":"2026-12-17","createdAt":"2026-12-01","reminderDays":2,
             "payments":[{"id":"first","amount":25.13,"date":"2026-12-15","expenseId":"debit"}]},
            {"id":"settled","note":"Old","amount":50,"dueDate":"2026-12-10","createdAt":"2026-12-01","paidAt":"2026-12-10"},
            {"id":"silent","note":"Silent","amount":25,"dueDate":"2026-12-16","createdAt":"2026-12-01","reminderDays":null}
        ],"overview":{"outstanding":100.12,"paid":75.13,"dueSoonAmount":100.12,"dueSoonCount":2,
                      "overdueCount":0,"remainingAfterLoans":-15.01}}}
        """, LifeJson.Options)!;
    var loans = spend.Loans!.All!;
    var today = new DateOnly(2026, 12, 15);
    Check(WorkspaceRoute.Resolve("/loans") == WorkspacePage.Loans
        && loans[0].Remaining == 75.12m && loans[0].ReminderDue(today) && !loans[0].CanDelete,
        "The loan workspace preserves cents, inclusive reminder days, and payments linked to receipts.");
    Check(loans[1].Remaining == 0 && !loans[1].ReminderDue(today)
        && !loans[2].ReminderDue(today) && loans[2].ReminderDue(today.AddDays(1))
        && spend.Loans.Overview?.RemainingAfterLoans == -15.01m,
        "Legacy paid loans stay settled, early reminders are optional, and the overview shows a shortfall.");
}

static void TestRealtimePayload()
{
    var config = new RealtimeConfig(true, "key1", "ap1", "spend", "expense-added");
    Check(config.SocketUri()?.Host == "ws-ap1.pusher.com", "Use the configured Pusher cluster.");
    Check((config with { Cluster = "example.invalid/path" }).SocketUri() is null, "Reject an arbitrary socket host.");
    using var frame = JsonDocument.Parse(""" "{\"pathname\":\"status/data.json\",\"operationId\":\"operation1\"}" """);
    Check(Pusher.DecodeEvent("document-changed", frame.RootElement)?.Document == new DocumentChange("status/data.json", "operation1"),
        "Decode the string payload Pusher uses on the wire.");
    using var release = JsonDocument.Parse("""{"version":"0.1.7","url":"https://example.invalid/update.exe"}""");
    Check(Pusher.DecodeEvent("desktop-update-available", release.RootElement) == new RealtimeMessage(ReleaseVersion: "0.1.7"),
        "A release signal conveys only the version.");
}

static async Task TestIssuerRequests(HttpListener server, string origin, CancellationToken token)
{
    using var admin = new desktop_v2.Windows.IssuerClient(new Uri(origin), management: true);
    using var native = new desktop_v2.Windows.IssuerClient(new Uri(origin), management: false);
    async Task Reply(string path, string json, bool cookie, int status = 200)
    {
        var context = await server.GetContextAsync().WaitAsync(token);
        Check(context.Request.Url?.AbsolutePath == path && context.Request.Headers["Authorization"] == null,
            "Device management cannot rely on a Windows bearer grant.");
        Check((context.Request.Cookies["fixture"] != null) == cookie, "Portal cookies must stay in one window.");
        Check(context.Request.Headers["Origin"] == (context.Request.HttpMethod == "POST" ? origin : null),
            "Only management posts supply the configured origin.");
        context.Response.SetCookie(new Cookie("fixture", "local", "/"));
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/json";
        context.Response.Close(System.Text.Encoding.UTF8.GetBytes(json), false);
    }
    var list = admin.Request("devices", null, null, token);
    await Reply("/api/web/devices", "[]", false);
    Check((await list).GetArrayLength() == 0, "The roster is an array.");
    var revoke = admin.Request("device/revoke", new { device = Guid.NewGuid() }, null, token);
    await Reply("/api/web/device/revoke", """{"error":"reauthentication_required"}""", true, 403);
    try
    {
        await revoke;
        throw new InvalidOperationException("An expired management session cannot revoke a device.");
    }
    catch (desktop_v2.Windows.AuthorityRejected rejected) { Check(!rejected.RejectsRenewal, "Preserve native trust."); }
    var status = native.Request("status", null, null, token);
    await Reply("/api/windows/status", "{}", false);
    await status;
}

static async Task TestGoldHeads()
{
    Check(WorkspaceRoute.Resolve("/gaming") == WorkspacePage.GoldHeads, "Open the native RoK tracker.");
    var report = JsonSerializer.Deserialize<GoldHeadReport>("""
        {"total":190,"cost":690,"net":10,"days":2,"daily":5,
         "fresh":{"skills":"1111","invested":0,"remaining":690,"missing":500,"surplus":0,
         "percent":27.5,"affordable":8,"next":45,"etaDays":100,"eta":"2027-01-01"},
         "milestones":[{"upgrades":8,"cost":190,"missing":0}],"commanders":[],
         "history":[{"id":"previous","recordedAt":172800000,"total":190,"change":10}]}
        """, LifeJson.Options)!;
    Check(report.Fresh.Summary.Contains("500") && report.Fresh.Detail.Contains("2027-01-01") &&
        report.Milestones.Single().Status == "Бэлэн" && report.History.Single().Delta == "+10",
        "Show the shared expertise, pace and milestone calculations.");
    var changes = new List<GoldHeadChange>();
    var pending = new TaskCompletionSource();
    var editor = new GoldHeadEditor(change => { changes.Add(change); return pending.Task; });
    editor.Update(report, true);
    foreach (var invalid in new[] { "", "-1", "1.2", "1,00", "2147483648" })
    {
        editor.Input = invalid;
        await editor.SubmitAsync();
        Check(changes.Count == 0 && editor.Message != "", "Reject invalid inventory totals.");
    }
    await editor.ReadImageAsync(() => Task.FromResult<string?>("345"));
    Check(editor.Input == "345" && changes.Count == 0, "Review recognized inventory before saving.");
    await editor.ReadImageAsync(() => Task.FromResult<string?>("34 55"));
    Check(editor.Input == "345" && changes.Count == 0, "Never combine ambiguous counts.");
    editor.Input = "1,234";
    var save = editor.SubmitAsync();
    Check(!editor.CanSave && changes.Single() is { Total: 1234, ExpectedId: "previous" }, "Save an absolute total once.");
    editor.Input = "0";
    editor.Update(report with { Total = 201 }, true);
    pending.SetResult();
    await save;
    Check(editor.Input == "0", "Keep the draft typed during a save and refresh.");
    await editor.SubmitAsync();
    Check(changes.Last().Total == 0 && editor.Input == "", "Zero is a valid stock count.");
    await editor.SubmitAsync(undo: true);
    Check(changes.Last() is { Total: null, ExpectedId: "previous" }, "Undo only the confirmed latest entry.");
    editor.Update(null, false);
    Check(!editor.CanSave && !editor.CanUndo, "Older hubs cannot accept edits.");
}

static async Task TestAuthenticatedHttp()
{
    try
    {
        LifeConnection.Create("http://example.invalid", "test");
        throw new InvalidOperationException("Remote servers require HTTPS.");
    }
    catch (ArgumentException) { }

    var portProbe = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
    portProbe.Start();
    int port = ((IPEndPoint)portProbe.LocalEndpoint).Port;
    portProbe.Stop();
    using var server = new HttpListener();
    var origin = $"http://127.0.0.1:{port}";
    server.Prefixes.Add(origin + "/");
    server.Start();
    using var api = new LifeApi();
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
    await TestIssuerRequests(server, origin, timeout.Token);
    var connection = LifeConnection.Create(origin, "test");
    var fetch = api.SnapshotAsync(connection, timeout.Token);
    var request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.PathAndQuery == "/api/kotlin?workspace=1" && request.Request.Headers["x-mobile-secret"] == "test"
        && request.Request.Headers["x-timezone"] == "Asia/Ulaanbaatar", "Send the native mobile headers to the expected endpoint.");
    request.Response.Redirect(origin + "/never");
    request.Response.Close();
    try
    {
        await fetch;
        throw new InvalidOperationException("An authenticated redirect was accepted.");
    }
    catch (LifeApiException error) { Check(error.Message.Contains("чиглүүллээ"), "The redirect must be surfaced."); }

    fetch = api.SnapshotAsync(connection, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    var body = """{"ok":true,"version":1,"generatedAt":"2026-10-11T16:30:00Z","calendarDate":"2026-10-12","spend":{"todayTotal":12.34}}"""u8.ToArray();
    request.Response.ContentType = "application/json";
    request.Response.ContentLength64 = body.Length;
    await request.Response.OutputStream.WriteAsync(body, timeout.Token);
    request.Response.Close();
    var snapshot = await fetch;
    Check(snapshot.CalendarDate == new DateOnly(2026, 10, 12) && snapshot.Spend?.TodayTotal == 12.34m && snapshot.Heater is null,
        "Retain the authoritative date and cents when optional fields are absent.");

    var heads = new GoldHeadChange("fixture-heads-operation", null, 345);
    var savingHeads = api.SaveGoldHeadsAsync(connection, heads, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=gold-heads" && request.Request.Headers["x-mobile-secret"] == "test" &&
        await JsonSerializer.DeserializeAsync<GoldHeadChange>(request.Request.InputStream, LifeJson.Options, timeout.Token) == heads,
        "Send only the expected inventory ID, operation ID and total to the authenticated tracker.");
    await Reply("""{"ok":true,"operationId":"fixture-heads-operation"}""");
    await savingHeads;

    var salary = new SalaryDraft("fixture-entry-123", "2026-10", 100, null, null);
    var preview = api.PreviewSalaryAsync(connection, salary, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=salary-logs" && request.Request.Headers["x-mobile-secret"] == "test",
        "Use the authenticated salary endpoint.");
    await Reply("""{"ok":true,"estimate":{"netUsd":75,"netMnt":null}}""");
    Check(await preview == new SalaryEstimate(75, null), "Preview without a rate keeps the USD estimate.");
    var receipt = new SalaryChange("receive", "fixture-salary-op", new("test", 2),
        salary with { Receipt = new(250.25m, "2026-10-12T00:00:00Z") });
    var record = api.SaveSalaryAsync(connection, receipt, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(await JsonSerializer.DeserializeAsync<SalaryChange>(request.Request.InputStream, LifeJson.Options, timeout.Token) == receipt,
        "Preserve the salary version, operation ID and locked amount.");
    await Reply("""{"ok":true,"operationId":"fixture-salary-op","id":"fixture-entry-123"}""");
    await record;
    var stale = api.SaveSalaryAsync(connection, receipt, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    request.Response.StatusCode = 409;
    await Reply("""{"error":"changed"}""");
    try { await stale; throw new InvalidOperationException("A stale salary save was accepted."); }
    catch (LifeApiException error) { Check(error.Conflict && error.Rejected, "Refresh after a rejected salary save."); }

    var suggestion = api.SuggestSavingsAsync(connection, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=savings" && request.Request.HttpMethod == "POST"
        && request.Request.Headers["x-mobile-secret"] == "test", "Use the authenticated savings endpoint.");
    using (var bodyJson = await JsonDocument.ParseAsync(request.Request.InputStream, cancellationToken: timeout.Token))
    {
        var command = bodyJson.RootElement;
        Check(command.GetProperty("action").GetString() == "suggest" && command.GetPropertyCount() == 1,
            "Request the current cycle without sending local loan records or model settings.");
    }
    var suggestionReply = """
        {"ok":true,"draft":{"proof":"signing-fixture","recommendation":{"summary":"Preview","allocations":[{"accountId":"retirement","amount":12.34,"reason":"Goal"}]}}}
        """;
    await Reply(suggestionReply);
    var draft = await suggestion;
    Check(draft.Recommendation.Deserialize<SavingsPlan>(LifeJson.Options)?.Allocations.Single().Amount == 12.34m,
        "Decode recommendation amounts for review.");
    var save = api.SaveSavingsPlanAsync(connection, "fixture-plan-operation", draft, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    using (var bodyJson = await JsonDocument.ParseAsync(request.Request.InputStream, cancellationToken: timeout.Token))
    {
        var command = bodyJson.RootElement;
        Check(command.GetProperty("operationId").GetString() == "fixture-plan-operation"
            && command.GetProperty("draft").GetProperty("proof").GetString() == "signing-fixture"
            && JsonElement.DeepEquals(command.GetProperty("draft").GetProperty("recommendation"), draft.Recommendation),
            "Return the original signed recommendation when confirming the save.");
    }
    await Reply("""{"ok":true}""");
    await save;

    const string loanOperation = "fixture-loan-payment";
    var repayment = api.FinanceAsync(connection, new("pay-loan", loanOperation, "loan", Expense:
        new("debit", 125.51m, "2026-12-15")), timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    using (var bodyJson = await JsonDocument.ParseAsync(request.Request.InputStream, cancellationToken: timeout.Token))
    {
        Check(request.Request.Url?.Query == "?module=finance-allocation"
            && bodyJson.RootElement.GetProperty("operationId").GetString() == loanOperation
            && bodyJson.RootElement.GetProperty("expense").GetProperty("amount").GetDecimal() == 125.51m,
            "Send the exact amount and stable operation ID to the shared loan endpoint.");
    }
    await Reply("""{"ok":true,"operationId":"fixture-loan-payment"}""");
    await repayment;

    var futureSuggestion = api.SuggestSavingsAsync(connection, timeout.Token, 3_650_000.75m);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    using (var bodyJson = await JsonDocument.ParseAsync(request.Request.InputStream, cancellationToken: timeout.Token))
    {
        var command = bodyJson.RootElement;
        Check(command.GetProperty("action").GetString() == "suggest" && command.GetPropertyCount() == 2
            && command.GetProperty("futureSalary").GetDecimal() == 3_650_000.75m,
            "Send only the suggestion action and exact future salary. The server selects loans for that cycle.");
    }
    await Reply("""{"ok":true,"draft":{"proof":"future-proof","futureSalary":3650000.75,"recommendation":{"summary":"Future plan"}}}""");
    var futureDraft = await futureSuggestion;
    var validate = api.ValidateFutureSalaryPlanAsync(connection, futureDraft, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    using (var bodyJson = await JsonDocument.ParseAsync(request.Request.InputStream, cancellationToken: timeout.Token))
    {
        var command = bodyJson.RootElement;
        Check(command.GetProperty("action").GetString() == "validate-future-plan"
            && command.GetProperty("draft").GetProperty("futureSalary").GetDecimal() == 3_650_000.75m,
            "Revalidate the future forecast before the Windows-only save.");
    }
    await Reply("""{"ok":true}""");
    await validate;

    var transfer = api.TransferSavingsAsync(connection, new("fixture-transfer-operation", "retirement",
        -17.42m, new(2026, 10, 12), "Bank withdrawal"), timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    using (var bodyJson = await JsonDocument.ParseAsync(request.Request.InputStream, cancellationToken: timeout.Token))
    {
        var command = bodyJson.RootElement;
        Check(command.GetProperty("action").GetString() == "transfer" && command.GetProperty("amount").GetDecimal() == -17.42m
            && command.GetProperty("date").GetString() == "2026-10-12", "Send a signed amount and the bank value date.");
    }
    await Reply("""{"ok":true}""");
    await transfer;

    var refreshBank = api.RefreshBankAsync(connection, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=refresh-balance" && request.Request.HttpMethod == "POST"
        && request.Request.Headers["x-mobile-secret"] == "test", "Ask the phone through the shared authenticated refresh action.");
    await Reply("""{"ok":true,"sender":"132525"}""");
    await refreshBank;

    var bank = new BankSwitchCommand("start", Guid.NewGuid().ToString("N"), "cycle", null,
        120001.50m, 50.01m, 100, "132525");
    var changeBank = api.ChangeBankAsync(connection, bank, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=bank-switch" && request.Request.Headers["x-mobile-secret"] == "test"
        && await JsonSerializer.DeserializeAsync<BankSwitchCommand>(request.Request.InputStream, LifeJson.Options, timeout.Token) == bank,
        "Bank switch uses the authenticated device API with exact balances.");
    await Reply(JsonSerializer.Serialize(new { ok = true, operationId = bank.OperationId }));
    await changeBank;
    var correction = new BankSwitchCommand("correct", Guid.NewGuid().ToString("N"), "cycle", bank.OperationId,
        Fee: 200m, Transfer: 119801.50m, TdbHeld: 725.42m, Sender: "GolomtBank",
        ReceiptMinute: BankSwitchCommand.ReadReceiptMinute("2026-11-24 10:55"));
    Check(correction.ReceiptMinute == "2026-11-24T10:55" && BankSwitchCommand.ReadReceiptMinute(" ") == null,
        "An earlier receipt needs an explicit Ulaanbaatar minute.");
    var correctBank = api.ChangeBankAsync(connection, correction, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=bank-switch" && request.Request.Headers["x-mobile-secret"] == "test"
        && await JsonSerializer.DeserializeAsync<BankSwitchCommand>(request.Request.InputStream, LifeJson.Options, timeout.Token) == correction,
        "Correct the existing switch through the same authenticated request and preserve cents.");
    await Reply(JsonSerializer.Serialize(new { ok = true, operationId = correction.OperationId }));
    await correctBank;
    var reviewed = JsonSerializer.Deserialize<BankSwitch>("""
        {"id":"fixture","status":"pending","sender":"GolomtBank","opening":50.01,"transfer":119901.50,
        "correction":{"id":"review","transfer":119801.50,"tdbHeld":725.42,"fee":200,"receiptMinute":"2026-11-24T10:55"},
        "incoming":{"balance":119851.51,"amount":119801.50}}
        """, LifeJson.Options)!;
    Check(reviewed.Summary().Contains("2026-11-24 10:55") && reviewed.Summary().Contains("Хоёр SMS шалгах")
        && reviewed.Correction?.TdbHeld == 725.42m && reviewed.Summary().Contains($"Зөрүү {0:N2} ₮")
        && reviewed.Summary().Contains($"TDB-ийн түгжсэн дүн {725.42m:N2}"), "Check the residual separately from Golomt cash.");
    var switched = JsonSerializer.Deserialize<Spend>("""
        {"bankSwitchCycleId":"cycle","bankSwitch":{"id":"test","status":"completed","sender":"132525",
        "tdb":120001.50,"fee":100,"opening":50.01,"transfer":119901.50,"available":119951.51,"budgetOffset":-49.99},
        "balanceComparison":{"basis":"bank","currentBalance":119951.51},"dailyLimit":12345.67,
        "survival":{"status":"active","remaining":120001.50}}
        """, LifeJson.Options)!;
    Check(switched.BankSwitch?.Available == switched.DisplayBalance && switched.DisplayBalance == BankSwitchCommand.ReadAmount("119951.51")
        && switched.Survival?.Remaining == 120001.50m && switched.DailyAllowance == 12345.67m,
        "Show confirmed cash independently of the spending plan.");
    var expense = new ExpenseCreate("0123456789abcdef0123456789abcdef", 72.59m, "Lunch", "food", new(2026, 12, 2), "MNT");
    var capture = api.CreateExpenseAsync(connection, expense, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=expense-create" && request.Request.Headers["x-timezone"] == LifeConnection.TimeZone,
        "Use the authenticated native expense endpoint and calendar timezone.");
    var commandCopy = await JsonSerializer.DeserializeAsync<ExpenseCreate>(request.Request.InputStream, LifeJson.Options, timeout.Token);
    Check(commandCopy == expense, "Preserve the submitted ID, calendar date and cents.");
    await Reply("""{"version":1,"ok":true,"id":"0123456789abcdef0123456789abcdef"}""");
    await capture;

    Check(!commandCopy!.DifferentSource && !JsonSerializer.Serialize(commandCopy, LifeJson.Options).Contains("differentSource"),
        "Existing pending drafts and ordinary creates use the tracked account by default.");
    var external = expense with { OperationId = "1123456789abcdef0123456789abcdef", DifferentSource = true };
    var externalCapture = api.CreateExpenseAsync(connection, external, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(await JsonSerializer.DeserializeAsync<ExpenseCreate>(request.Request.InputStream, LifeJson.Options, timeout.Token) == external,
        "The protected capture draft and request retain the selected payment source.");
    await Reply("""{"version":1,"ok":true,"id":"1123456789abcdef0123456789abcdef","differentSource":true}""");
    await externalCapture;

    var source = new ExpenseSourceChange("2123456789abcdef0123456789abcdef", external.OperationId, 72.59m, "2026-12-02", false);
    var update = api.SaveExpenseSourceAsync(connection, source, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=expense-source" &&
        await JsonSerializer.DeserializeAsync<ExpenseSourceChange>(request.Request.InputStream, LifeJson.Options, timeout.Token) == source,
        "Switching back sends an explicit false for the selected expense without rewriting the bill.");
    await Reply("""{"version":1,"ok":true,"id":"2123456789abcdef0123456789abcdef","differentSource":false}""");
    await update;

    var refund = new BankRefundChange(Guid.NewGuid().ToString("N"), "debit", "credit", true);
    var link = api.SaveBankRefundAsync(connection, refund, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(request.Request.Url?.Query == "?module=bank-refund" && request.Request.Headers["x-mobile-secret"] == "test"
        && await JsonSerializer.DeserializeAsync<BankRefundChange>(request.Request.InputStream, LifeJson.Options, timeout.Token) == refund,
        "Link bank receipt IDs through the authenticated endpoint.");
    await Reply(JsonSerializer.Serialize(new { version = 1, ok = true, id = refund.OperationId }));
    await link;
    var unlink = refund with { OperationId = Guid.NewGuid().ToString("N"), Linked = false, ExpectedLinkedAt = "2026-12-02T10:00:00.000Z" };
    var wrongAck = api.SaveBankRefundAsync(connection, unlink, timeout.Token);
    request = await server.GetContextAsync().WaitAsync(timeout.Token);
    Check(await JsonSerializer.DeserializeAsync<BankRefundChange>(request.Request.InputStream, LifeJson.Options, timeout.Token) == unlink,
        "An unlink must name the original link revision.");
    await Reply(JsonSerializer.Serialize(new { version = 1, ok = true, id = refund.OperationId }));
    try { await wrongAck; throw new InvalidOperationException("The wrong receipt must not confirm an unlink."); }
    catch (LifeApiException) { }

    async Task Reply(string json)
    {
        var bytes = System.Text.Encoding.UTF8.GetBytes(json);
        request.Response.ContentType = "application/json";
        request.Response.ContentLength64 = bytes.Length;
        await request.Response.OutputStream.WriteAsync(bytes, timeout.Token);
        request.Response.Close();
    }
}

static void TestBankRefund()
{
    var rows = JsonSerializer.Deserialize<Transaction[]>("""
        [{"id":"purchase","amount":60,"bank":{"id":"debit","direction":"expense","date":"2026-12-01","amount":60.42},"refundLinkable":true},
         {"id":"credit","amount":60.42,"bankOnly":true,"bank":{"id":"credit","direction":"income","date":"2026-12-02","amount":60.42},"refundLinkable":true}]
        """, LifeJson.Options)!;
    var debit = rows[0];
    var credit = rows[1];
    var change = BankRefundChange.Create(credit, debit);
    Check(change.Linked && change.DebitId == "debit" && change.CreditId == "credit" && change.ExpectedLinkedAt is null
        && !JsonSerializer.Serialize(change, LifeJson.Options).Contains("expectedLinkedAt") &&
        BankRefundChange.CanChoose(debit with { Id = "debit", BankOnly = true }, credit),
        "Pair either way using exact bank amounts and IDs, even if the debit has no expense.");
    Check(!BankRefundChange.CanChoose(debit, credit with { RefundLinkable = false }) &&
        !BankRefundChange.CanChoose(debit, credit with { Bank = credit.Bank! with { Amount = 60.43m } }) &&
        !BankRefundChange.CanChoose(debit, credit with { Bank = credit.Bank! with { Date = "2026-11-30" } }) &&
        !BankRefundChange.CanChoose(debit, credit with { Bank = credit.Bank! with { Direction = "expense" } }),
        "Exclude claimed receipts, older credits, wrong directions and one-cent differences.");
    const string revision = "2026-12-02T10:00:00.000Z";
    var linked = debit with { RefundLinkable = false, RefundUnlinkable = true, RefundPartnerId = "credit", RefundLinkedAt = revision };
    var linkedCredit = credit with { RefundLinkable = false, RefundUnlinkable = true, RefundPartnerId = "debit", RefundLinkedAt = revision };
    var undo = BankRefundChange.Create(linked, linkedCredit);
    Check(!undo.Linked && undo.ExpectedLinkedAt == revision && !BankRefundChange.CanChoose(linked, credit),
        "Require a reciprocal link and preserve its revision verbatim for undo.");
}

static async Task TestBankRefundRows()
{
    var api = new FixtureApi();
    using var session = new SyncSession(LifeConnection.Create("https://example.invalid", "fixture"), api,
        new FixtureRealtime(), null, _ => { });
    var now = DateTimeOffset.UtcNow;
    var debit = new Transaction("debit", "Test purchase", "other", "2026-12-01", 20.25m,
        new("expense", 20.25m, Id: "debit", Date: "2026-12-01"), BankOnly: true, RefundLinkable: true);
    var credit = debit with { Id = "credit", Note = "Test reversal", Bank = debit.Bank! with { Id = "credit", Direction = "income" } };
    Snapshot SnapshotWith(params Transaction[] transactions) => new(true, 1, now, null, "MNT",
        new(0, 0, 0, [], null, transactions, null), null, null, null, null);
    session.Start(SnapshotWith(credit, debit));
    var expense = new Expense(credit.Id, credit.Amount, credit.Note, "other", now);
    BankRefundChange? sent = null;
    var row = new TransactionRow(expense, session, (_, _) => Task.CompletedTask, bankOnly: true,
        saveRefund: (command, _) => { sent = command; return Task.CompletedTask; });
    void Apply(Transaction data, string partner = "") =>
        row.Apply(expense, [], "2026.12.01", "+20.25 ₮", "Банкны орлого", sourceExpense: data, refundDetail: partner);
    Apply(credit with { RefundLinkable = false });
    Check(!row.CanManageRefund && !row.HasRefund, "A legacy snapshot has no bank linking controls.");
    Apply(credit);
    Check(row.CanManageRefund && row.CategoryLabel == "Орлого", "An eligible credit offers refund linking.");
    var command = BankRefundChange.Create(credit, debit);
    await row.SaveRefundAsync(command);
    var refresh = await api.Next();
    var linked = credit with { RefundLinkable = false, RefundPartnerId = debit.Id, RefundUnlinkable = true, RefundLinkedAt = now.ToString("O") };
    refresh.SetResult(SnapshotWith(linked, debit));
    await WaitFor(() => !session.IsRefreshing);
    Apply(linked, "Анхны төлбөр · Test purchase");
    Check(sent == command && row.HasRefund && row.CanManageRefund && row.CategoryLabel == "Буцаалт" && row.MatchesSearch("purchase"),
        "The refreshed credit identifies its payment, remains searchable and allows undo.");
    Apply(credit);
    Check(!row.HasRefund && row.CategoryLabel == "Орлого" && !row.MatchesSearch("purchase"),
        "Remote undo clears the old label and search match on a reused row.");
}

static async Task TestSync()
{
    var start = DateTimeOffset.UtcNow;
    var api = new FixtureApi();
    var live = new FixtureRealtime();
    var connection = LifeConnection.Create("https://example.invalid", "fixture");
    var pusher = new RealtimeConfig(true, "key", "ap1", "spend", "expense-added");
    Snapshot SnapshotWith(params Expense[] rows) => new(true, 1, start, null, "MNT",
        new(0, 0, 0, rows, null, null, null), new(), pusher, null, null);
    var alerts = new List<Alert>();
    BackgroundCache? cache = null;
    using var session = new SyncSession(connection, api, live, null, value => cache = value);
    session.Notify += alerts.Add;
    session.Start(SnapshotWith(new Expense("history", 9, null, null, start.AddMinutes(-1))));
    Check(alerts.Count == 0, "Existing expenses seed the baseline silently.");

    live.Emit(new(State: RealtimeState.Subscribed));
    var subscribed = await api.Next();
    live.Emit(new(Document: new("status/data.json", "heater")));
    live.Emit(new(Document: new("status/data.json", "heater")));
    var expense = new Expense("bank", 12, "Fixture", null, start.AddSeconds(1));
    live.Emit(new(Expense: new("MNT", [expense], null)));
    live.Emit(new(Expense: new("MNT", [expense], null)));
    subscribed.SetResult(SnapshotWith());
    var trailing = await api.Next();
    Check(session.Expenses.Single().Id == "bank", "A read started before the event must preserve the live expense.");
    trailing.SetResult(SnapshotWith(expense));
    await WaitFor(() => !session.IsRefreshing);
    Check(session.Expenses.Count() == 1, "A canonical snapshot merges a live expense ID.");
    Check(alerts.Count(alert => alert.Kind == AlertKind.Expense) == 1, "Duplicate live and catch-up expenses alert once.");
    Check(alerts.Count(alert => alert.Kind == AlertKind.Document) == 1, "One operation ID produces one change alert.");
    Check(cache?.ExpenseIds?.Contains("bank") == true, "Persist the merged ID history.");

    live.Emit(new(Document: new("gaming/data.json", "heads")));
    var gaming = await api.Next();
    live.Emit(new(Document: new("gaming/data.json", "heads")));
    gaming.SetResult(SnapshotWith(expense));
    await WaitFor(() => !session.IsRefreshing);

    live.Emit(new(State: RealtimeState.Reconnecting));
    live.Emit(new(State: RealtimeState.Subscribed));
    var catchUp = await api.Next();
    catchUp.SetException(new HttpRequestException());
    await WaitFor(() => !session.IsRefreshing);
    Check(session.State == SyncState.Stale && session.Expenses.Single().Id == "bank", "A failed read retains the last accepted snapshot.");

    session.Refresh();
    var late = await api.Next();
    session.Dispose();
    late.SetResult(SnapshotWith(new Expense("old-session", 1, null, null, start)));
    await WaitFor(() => !session.IsRefreshing);
    Check(session.Expenses.Single().Id == "bank", "A late response must not be applied after session disposal.");
    Check(api.Reads == 5, "A gaming invalidation, reconnect and manual refresh each trigger one read.");
}

static async Task TestElectricityReminder()
{
    var due = DateTimeOffset.Parse("2026-12-15T13:00:00Z");
    var cycle = new DateOnly(2026, 12, 15);
    var meter = new ElectricityMeter(new(2026, 12, 2), new(2026, 12, 2));
    var realtime = new FixtureRealtime();
    var api = new FixtureApi();
    var connection = LifeConnection.Create("https://example.invalid", "fixture");
    var snapshot = new Snapshot(true, 1, due, cycle, "MNT", null, null,
        new(true, "key", "ap1", "spend", "expense-added"), null, null, Electricity: meter);
    var alerts = new List<Alert>();
    BackgroundCache? cache = null;
    using var session = new SyncSession(connection, api, realtime, null, value => cache = value);
    session.Notify += alerts.Add;
    session.Start(snapshot);
    session.Tick(due.AddSeconds(-1));
    Check(alerts.Count == 0, "Wait until 21:00 Ulaanbaatar before reminding about the meter.");
    session.Tick(due);
    session.Tick(due.AddMinutes(10), resumed: true);
    Check(alerts.Count == 1 && alerts[0].Kind == AlertKind.Electricity && cache?.LastElectricityReminder == cycle,
        "Deliver one electricity reminder per cycle and persist it across restarts.");

    var nextDue = due.AddMonths(1);
    realtime.Emit(new(Document: new("electricity/data.json", "meter-reading")));
    (await api.Next()).SetResult(snapshot with { Electricity = meter with { LatestReading = new(2027, 1, 15) } });
    await WaitFor(() => !session.IsRefreshing);
    session.Tick(nextDue);
    Check(alerts.Count == 1, "A synced reading clears the outstanding reminder before the next cycle alert.");
}

static async Task TestWorkspaceCache()
{
    var now = DateTimeOffset.UtcNow;
    var connection = LifeConnection.Create("https://example.invalid", "fixture");
    var cached = new Snapshot(true, 1, now, new(2026, 12, 2), "MNT",
        new(72.59m, null, null, null, null, null, null), null, null, null, null);
    var api = new FixtureApi();
    using var session = new SyncSession(connection, api, new FixtureRealtime(), null, _ => { });
    var accepted = new List<CachedWorkspace>();
    session.SnapshotConfirmed += accepted.Add;
    session.Start(cached: new(connection.Scope, now, cached));
    var offline = await api.Next();
    Check(session.IsFromDisk && session.Current == cached && session.LastSync == now && accepted.Count == 0,
        "Display the cached projection and source time without treating it as confirmed.");
    offline.SetException(new HttpRequestException());
    await WaitFor(() => !session.IsRefreshing);
    Check(session.IsFromDisk && session.State == SyncState.Stale, "An offline startup retains the saved workspace.");
    session.Refresh();
    var refresh = await api.Next();
    var latest = cached with { Spend = cached.Spend! with { TodayTotal = 100m } };
    refresh.SetResult(latest);
    await WaitFor(() => !session.IsRefreshing);
    Check(!session.IsFromDisk && session.State == SyncState.Ready && accepted.Single().Snapshot == latest,
        "A confirmed server response replaces the disk projection.");

    var otherApi = new FixtureApi();
    using var other = new SyncSession(connection with { Scope = Guid.NewGuid() }, otherApi, new FixtureRealtime(), null, _ => { });
    other.Start(cached: new(connection.Scope, now, cached));
    var otherRead = await otherApi.Next();
    Check(other.Current is null, "A new connection scope must never display the previous account's cached data.");
    otherRead.SetResult(latest);
    await WaitFor(() => !other.IsRefreshing);
}

static async Task TestTransactionCategory()
{
    var now = DateTimeOffset.UtcNow;
    var expense = new Expense("restaurant", 65.42m, "Бусад", "other", now, CategoryEditable: true);
    var transaction = new Transaction(expense.Id, expense.Note, expense.Category, "2026-11-24", expense.Amount, null,
        BillLinkable: true);
    Category[] categories = [new("other", "Бусад"), new("bills", "Төлбөр"), new("savings", "Savings")];
    Snapshot WithCategory(string category) => new(true, 1, now, null, "MNT",
        new(null, null, null, [expense with { Category = category }], categories, null, null),
        null, null, null, null);
    var api = new FixtureApi();
    using var session = new SyncSession(LifeConnection.Create("https://example.invalid", "fixture"), api,
        new FixtureRealtime(), null, _ => { });
    var writes = Channel.CreateUnbounded<(ExpenseCategoryChange Change, TaskCompletionSource Reply)>();
    var row = new TransactionRow(expense, session, (change, _) =>
    {
        var reply = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        writes.Writer.TryWrite((change, reply));
        return reply.Task;
    }, saveSource: (_, _) => Task.CompletedTask);
    session.Changed += () =>
    {
        var current = session.Current!.Spend!.Expenses![0];
        row.Apply(current, categories, "Nov 24", "65.42 MNT", linkableExpense: transaction with { Category = current.Category });
    };
    session.Start(WithCategory("other"));
    Check(row.Description == "" && row.CategoryLabel == "Бусад" && row.Options.Length == 2,
        "Display the repeated label once and supply the configured purchase categories.");
    Check(row.MatchesSearch("БУСАД") && row.MatchesSearch("nov 24") && row.MatchesSearch("65.42")
          && !row.MatchesSearch("absent fixture"),
        "Ledger and command palette use the same category, date and amount search.");
    Check(row.CanLinkBill,
        "A non-bill expense can be linked directly without first saving its category.");
    var receipt = JsonSerializer.Deserialize<BankReceipt>("""{"direction":"expense","missingAmount":135}""", LifeJson.Options)!;
    var linked = transaction with { SourceEditable = true, DifferentSource = true, BillId = "rent", BillLinkable = false };
    row.Apply(expense with { CategoryEditable = false }, categories, "Nov 24", "65.42 MNT", sourceExpense: linked);
    Check(row.SourceExpense == linked && !row.HasPicker && !row.CanLinkBill, "A linked manual expense can still change its source.");
    row.Apply(expense, categories, "Nov 24", "65.42 MNT", sourceExpense: linked with { Bank = receipt });
    Check(row.SourceExpense is null, "An SMS receipt cannot be changed into a manual payment.");
    Check(receipt.MissingAmount == 135m, "Read a recorded reconciliation difference from the bank receipt.");
    row.Apply(expense, categories, "Nov 24", "65.42 MNT", receipt: new("65.42", "500", "Nov 24", "", "135 ₮"));
    Check(row.HasMissing && row.MissingLabel == "Бүртгэлгүй дүн · 135 ₮", "Display the difference below its receipt.");
    row.Apply(expense, categories, "Nov 24", "65.42 MNT", linkableExpense: transaction);
    Check(!row.HasMissing && row.MissingLabel == "", "A row without a recorded difference has no separator.");
    row.ChooseCategory("other");
    Check(!writes.Reader.TryRead(out _), "Choosing the accepted category must not send a write.");

    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
    session.Refresh();
    var oldRead = await api.Next();
    row.ChooseCategory("bills");
    var sent = await writes.Reader.ReadAsync(timeout.Token);
    Check(sent.Change.ExpenseId == expense.Id && sent.Change.ExpectedCategory == "other" && sent.Change.Category == "bills",
        "Write only the selected category for the selected expense ID.");
    sent.Reply.SetException(new HttpRequestException());
    await WaitFor(() => row.CanRetry);
    Check(row.SelectedCategory == "bills" && !row.CanLinkBill,
        "Keep an unconfirmed category available to retry and hide Connect bill until it is saved.");
    var retryTask = row.SaveAsync();
    var retry = await writes.Reader.ReadAsync(timeout.Token);
    Check(retry.Change == sent.Change, "Retry the same operation ID and category.");
    retry.Reply.SetResult();
    await retryTask;

    oldRead.SetResult(WithCategory("other"));
    var following = await api.Next();
    Check(row.SelectedCategory == "bills", "An older in-flight snapshot cannot overwrite a confirmed edit.");
    following.SetResult(WithCategory("bills"));
    await WaitFor(() => !session.IsRefreshing);
    Check(row.SelectedCategory == "bills" && row.CanPick && row.CanLinkBill,
        "Once saved, the Bills category makes Connect bill visible on the expense row.");

    row.Apply(expense with { Category = "travel" }, categories, "Nov 24", "65.42 MNT",
        linkableExpense: transaction with { Category = "travel" });
    Check(row.SelectedCategory == "travel" && row.Options[0].Id == "travel" && row.CanLinkBill && !writes.Reader.TryRead(out _),
        "A remote category change and rebuilt options must update the display without sending a save.");
}

static async Task TestHeaterEditor()
{
    var operations = Channel.CreateUnbounded<(HeaterWrite? Write, TaskCompletionSource<HeaterDocument> Response)>();
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
    var initial = new HeaterDocument(true, new HeaterSchedule(), new("fixture", 1));
    int dashboardRefreshes = 0;
    using var editor = new HeaterEditor((write, _) =>
    {
        var reply = new TaskCompletionSource<HeaterDocument>(TaskCreationOptions.RunContinuationsAsynchronously);
        operations.Writer.TryWrite((write, reply));
        return reply.Task;
    }, () => dashboardRefreshes++);

    editor.Refresh();
    var read = await operations.Reader.ReadAsync(timeout.Token);
    Check(read.Write is null, "Opening the shared schedule is a read.");
    read.Response.SetResult(initial);
    await WaitFor(() => editor.HasSchedule);
    Check(!editor.SaveCommand.CanExecute(null), "A clean remote schedule cannot echo as a write.");

    editor.Refresh();
    read = await operations.Reader.ReadAsync(timeout.Token);
    editor.Ranges = "23:30-00:45";
    read.Response.SetResult(initial with { Version = new("fixture", 2) });
    await WaitFor(() => editor.Conflict);
    Check(editor.Ranges == "23:30-00:45", "A remote revision arriving during editing must preserve the draft.");
    editor.KeepEditsCommand.Execute(null);
    editor.SaveCommand.Execute(null);
    var send = await operations.Reader.ReadAsync(timeout.Token);
    Check(send.Write?.Expected?.Revision == 2, "Keep edits must use the reviewed version.");
    editor.Ranges = "23:00-00:45";
    send.Response.SetException(new HttpRequestException());
    await WaitFor(() => editor.SaveLabel == "Дахин хадгалах" && editor.SaveCommand.CanExecute(null));
    editor.SaveCommand.Execute(null);
    var retry = await operations.Reader.ReadAsync(timeout.Token);
    Check(retry.Write == send.Write, "An ambiguous response must retry the exact payload and operation ID.");
    retry.Response.SetResult(new(true, send.Write!.Schedule, new("fixture", 3)));
    var trailing = await operations.Reader.ReadAsync(timeout.Token);
    Check(trailing.Write?.Expected?.Revision == 3 && trailing.Write.OperationId != send.Write.OperationId
        && trailing.Write.Schedule.Periods?.Single().Start == "23:00", "A draft made during the save receives a trailing operation.");
    trailing.Response.SetResult(new(true, trailing.Write!.Schedule, new("fixture", 4)));
    await WaitFor(() => dashboardRefreshes == 2 && !editor.SaveCommand.CanExecute(null));
    Check(editor.Ranges == "23:00-00:45", "The draft survives the first acknowledgement and is accepted on the trailing save.");
}

static async Task TestRemoteShutdown()
{
    var clock = new FixtureClock();
    var registration = new PcRegistration(Guid.NewGuid(), "recorded-fixture-pc", "Fixture", true, false, [], []);
    var persisted = registration;
    var reports = new List<string>();
    int executions = 0;
    string status = "pending";
    string? behavior = null;
    TaskCompletionSource<PcReply>? pendingAuth = null;
    var command = new PcCommand("fixture-command-id", status, 60_000);
    Task<PcReply> Transport(PcRequest request, CancellationToken token)
    {
        switch (request.Action)
        {
            case "sync":
                return Task.FromResult(new PcReply(true, clock.GetUtcNow().ToUnixTimeMilliseconds(),
                    [new(registration.DeviceId, true, [command with { Status = status }])], null, false));
            case "claim":
                status = "countdown";
                return Task.FromResult(new PcReply(true, 1, null, command with { Status = status }, false));
            case "begin":
                status = "executing";
                if (behavior == "lost")
                    return Task.FromException<PcReply>(new HttpRequestException());
                if (behavior == "delayed")
                {
                    pendingAuth = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    return pendingAuth.Task;
                }
                return Task.FromResult(new PcReply(true, 1, null, command with { Status = status }, true));
            case "accepted":
            case "failed":
            case "cancel":
                status = request.Action;
                reports.Add(status);
                return Task.FromResult(new PcReply(true, 1, null, null, false));
            default:
                throw new InvalidOperationException("Unexpected desktop fixture action.");
        }
    }

    RemoteShutdown Controller(PcRegistration value) => new(value, "fixture-token", Transport, save => persisted = save,
        () => { executions++; }, clock);
    using var first = Controller(registration);
    first.Refresh();
    Check(first.HasCountdown && persisted.Consumed.Contains(command.Id), "Persist the remote command ID before starting its countdown.");
    first.Refresh();
    Check(first.HasCountdown && reports.Count == 0, "Repeated sync keeps one active countdown.");
    for (int index = 0; index < 29; index++)
    {
        clock.Advance(1);
        first.Tick();
    }
    Check(executions == 0, "The executor cannot run before the full countdown.");
    clock.Advance(1);
    first.Tick();
    Check(executions == 1 && reports.SequenceEqual(["accepted"]), "Only final authorization permits one execution and report.");
    status = "pending";
    using var restarted = Controller(persisted);
    restarted.Refresh();
    Check(!restarted.HasCountdown, "Restart and replay cannot execute a consumed command.");

    void Reopen(string id, int duration = 60)
    {
        status = "pending";
        command = new(id, status, clock.GetUtcNow().ToUnixTimeMilliseconds() + duration * 1000);
    }
    void AdvanceCountdown(RemoteShutdown controller)
    {
        for (int index = 0; index < 30; index++)
        {
            clock.Advance(1);
            controller.Tick();
        }
    }

    Reopen("fixture-expired-cmd", duration: 30);
    restarted.Refresh();
    Check(!restarted.HasCountdown, "Expired and too-short requests are not claimed.");

    Reopen("fixture-lost-ack");
    restarted.Refresh();
    behavior = "lost";
    AdvanceCountdown(restarted);
    Check(executions == 1 && reports.Last() == "failed", "Lost final authorization must leave Windows running.");

    Reopen("fixture-android-cancel");
    restarted.Refresh();
    await WaitFor(() => restarted.HasCountdown);
    var numberOfReports = reports.Count;
    status = "canceled";
    restarted.Refresh();
    await WaitFor(() => !restarted.HasCountdown && reports.Count > numberOfReports);
    Check(executions == 1, "Android cancellation clears the countdown.");

    Reopen("fixture-resume-cancel");
    restarted.Refresh();
    await WaitFor(() => restarted.HasCountdown);
    numberOfReports = reports.Count;
    clock.Advance(6);
    restarted.Tick();
    Check(!restarted.HasCountdown, "A clock gap cancels the countdown.");
    await WaitFor(() => reports.Count > numberOfReports);
    Check(reports.Last() == "cancel", "A canceled countdown is reported to Android.");

    Reopen("fixture-auth-cancel");
    restarted.Refresh();
    await WaitFor(() => restarted.HasCountdown);
    behavior = "delayed";
    AdvanceCountdown(restarted);
    Check(restarted.HasCountdown && pendingAuth is not null, "The fixture is awaiting authorization.");
    restarted.Suspend();
    pendingAuth!.SetResult(new(true, 1, null, command with { Status = "executing" }, true));
    await Task.Delay(50);
    numberOfReports = reports.Count;
    restarted.Resume();
    await WaitFor(() => reports.Count > numberOfReports);
    Check(!restarted.HasCountdown && executions == 1 && reports.Last() == "failed",
        "An authorization that arrives after sleep cannot execute. Its pending report retries after resume.");
}

static async Task WaitFor(Func<bool> condition)
{
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
    while (!condition())
        await Task.Delay(10, timeout.Token);
}

sealed class FixtureApi : ILifeApi
{
    private readonly Channel<TaskCompletionSource<Snapshot>> reads = Channel.CreateUnbounded<TaskCompletionSource<Snapshot>>();
    public int Reads { get; private set; }
    public Task<RealtimeSignature> AuthorizeRealtimeAsync(LifeConnection connection, string? channel, string socketId, CancellationToken token)
        => throw new InvalidOperationException("Fixture realtime does not use HTTP authorization.");
    public Task<Snapshot> SnapshotAsync(LifeConnection connection, CancellationToken cancellationToken)
    {
        Reads++;
        var pending = new TaskCompletionSource<Snapshot>(TaskCreationOptions.RunContinuationsAsynchronously);
        reads.Writer.TryWrite(pending);
        return pending.Task;
    }

    public async Task<TaskCompletionSource<Snapshot>> Next()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        return await reads.Reader.ReadAsync(timeout.Token);
    }
}

sealed class FixtureRealtime : IRealtime
{
    private Action<RealtimeMessage>? callback;
    public Task RunAsync(Uri endpoint, string documentChannel, Func<string?, string, CancellationToken, Task<RealtimeSignature>> authorize,
        Action<RealtimeMessage> notify, CancellationToken cancellationToken)
    {
        callback = notify;
        return Task.Delay(Timeout.Infinite, cancellationToken);
    }

    public void Emit(RealtimeMessage message) => callback!(message);
}

sealed class TestContext : SynchronizationContext, IDisposable
{
    private readonly System.Collections.Concurrent.BlockingCollection<(SendOrPostCallback Callback, object? State)> items = new();

    public override void Post(SendOrPostCallback d, object? state) => items.Add((d, state));

    public void Run(Func<Task> test)
    {
        SetSynchronizationContext(this);
        try
        {
            var task = test();
            while (!task.IsCompleted)
            {
                if (items.TryTake(out var next, TimeSpan.FromSeconds(10)))
                    next.Callback(next.State);
                else
                    throw new TimeoutException("Sync fixture timed out.");
            }
            task.GetAwaiter().GetResult();
        }
        finally { SetSynchronizationContext(null); }
    }

    public void Dispose() => items.Dispose();
}


sealed class FixtureClock : TimeProvider
{
    private long seconds;
    public override long TimestampFrequency => 1;
    public override long GetTimestamp() => seconds;
    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UnixEpoch.AddSeconds(seconds);
    public void Advance(long value) => seconds += value;
}
