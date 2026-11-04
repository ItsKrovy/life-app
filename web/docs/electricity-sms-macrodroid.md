# Electricity balance checks with MacroDroid

Send `2162264` to `137004` once daily from the 15th until a positive outstanding
balance arrives. Stop requests for that month, and start again on the next 15th.
Upload replies independently so a temporary internet outage does not require
another paid SMS inquiry. The phone needs SMS access and permission to send to
this short code; allow MacroDroid background operation in Android battery settings.

The backend changes must be deployed before setting up the bill linkage. No new
secret or Android APK is required. Menu labels can differ between MacroDroid versions.

## 1. Link the existing bill

1. Open **Bills & subscriptions** (`/subscriptions`) and edit Electricity.
2. Set currency **MNT**, recurrence **Monthly**, and next unpaid due date to the
   appropriate **25th**. Keep the usual estimated amount until the real balance arrives.
3. Enter **2162264** in **Electricity account code (optional)**.
4. Keep **Essential bill** on if you want the estimate held in the Reserved Fund.
   Set **Autopay** if your bank/provider already pays it automatically.
5. Save. Only one bill may use this account code.

The electricity code links balance inquiries. **Remarks** is separate: it matches
the actual debit SMS from your bank and can automatically mark a bill paid. Keep
your existing bank matching configuration, or enter a distinctive part of the
electricity payment's bank remarks after inspecting a real debit.

## 2. Create global variables

Open MacroDroid → **Variables** → **+** and create:

| Name | Type | Initial value |
| --- | --- | --- |
| `electricityBillMonth` | String | Empty |
| `electricityPendingPayload` | String | Empty |
| `electricityPending` | Dictionary | Empty |

Use global variables so the macros share them. The month key is
`{year}-{month_digit}` (for example, `2026-11`). Insert Magic Text using the
**…** picker; square brackets also work when that is your chosen bracket style.
There is no monthly reset macro: the year/month comparison restarts requests
automatically even if the phone was off on the first day of the month.

## 3. Macro: Electricity — request

1. **Add macro** and name it **Electricity — request**.
2. **Trigger → Date/Time → Day/Time Trigger**: every day, **10:00**.
3. Add two conditions, joined with **AND**. Use **Compare Values** constraints
   (or an If block around the Send SMS action):
   - Integer: Magic Text **Day of month**, `{dayofmonth}`, is **greater than or equal to 15**.
   - String: global `electricityBillMonth` is **not equal** to `{year}-{month_digit}`.
4. **Action → Send SMS**:
   - Number: `137004`.
   - Message: `2162264`.
   - If you use two SIMs, select the SIM you use for this electricity account.
5. Save and enable the macro. Do not require internet for this macro: SMS uses
   the cellular service independently of the upload.

It sends at most one scheduled inquiry per day, starting on the 15th. No reply,
or a no-balance reply, leaves the conditions unchanged for tomorrow. Once a
positive reply is received, the receive macro records this month and requests stop.

## 4. Macro: Electricity — receive

1. Add another macro named **Electricity — receive**.
2. **Trigger → Call/SMS → SMS Received**:
   - Sender/number: `137004`.
   - Content: enable regular expression matching and use:

   ```regex
   (?is)^KOD:\s*2162264\s*,
   ```

3. Add **Set Variable** actions to populate four **String** entries in the
   global `electricityPending` dictionary:

   | Entry/key | Value |
   | --- | --- |
   | `sender` | `137004` |
   | `number` | `137004` |
   | `message` | Magic Text → SMS received → SMS message (`{sms_message}`) |
   | `timestamp` | Magic Text → System time (`{system_time}`), captured now |

   System time is Unix seconds; System time (ms) is also accepted. Store the
   value as a String. Capture it when receiving the message and retain that
   exact value for retries. The server also accepts ISO 8601 with a timezone.

4. Set global `electricityPendingPayload` to the dictionary's JSON:

   ```text
   {vjson=electricityPending}
   ```

   Use the Magic Text picker’s dictionary-to-JSON option if preferred. This
   serializes quotes and line breaks correctly; avoid inserting raw SMS text
   into a hand-built JSON string.

5. Add an **If** with **Compare Values → String**, using the received SMS
   message as the first value and enabling regex matching against:

   ```regex
   (?is)^KOD:\s*2162264\s*,\s*uldegdel:\s*(?=[\d,.]*[1-9])[\d,]+(?:\.\d{1,2})?\s*MNT\s+baina\.
   ```

6. Inside that If: **Set Variable → electricityBillMonth** to
   `{year}-{month_digit}`. End If.
7. Save and enable the macro. Do not add an internet constraint here: it must
   remember the positive balance and pending upload while offline.

This regex checks for a positive amount in the balance field. The no-balance
reply does not stop requests. The uploader is independent of the month marker,
so stopping inquiries does not stop retries of a bill awaiting upload.

## 5. Macro: Electricity — upload pending

1. Add a macro named **Electricity — upload pending**.
2. Add two triggers (MacroDroid treats multiple triggers as **OR**):
   - **MacroDroid Variable Change**: `electricityPendingPayload` changes.
   - **Regular Interval**: every **15 minutes**, to retry a failed upload.
3. Conditions, joined with AND:
   - `electricityPendingPayload` is not empty.
   - Internet/network connectivity is available.
4. Create these **local** variables in this macro:
   - `uploadPayload`: String.
   - `httpCode`: Integer.
   - `httpResponse`: String.
5. Set local `uploadPayload` to `{v=electricityPendingPayload}` and `httpCode`
   to `0`. This freezes the message being uploaded and avoids reusing an old
   success code after a timeout.
6. Add **HTTP Request**:
   - Method: **POST**.
   - URL: `https://glpzghoo.vercel.app/api` (or the same server URL as your bank macro).
   - Header: `x-sms-secret` = **the same secret your existing bank macro uses**.
   - Content type: `application/json`.
   - Body: `{lv=uploadPayload}`.
   - Save HTTP status/return code to local `httpCode`.
   - Save response body to local `httpResponse`.
   - Enable **Block next actions until complete**; choose a timeout such as 30 seconds.
7. Add an If with both conditions:
   - `httpCode = 200`.
   - Global `electricityPendingPayload` equals local `uploadPayload`.
8. Inside the If: clear `electricityPendingPayload` to an empty String.
9. On failure, leave the pending payload untouched. The interval will retry.
   Inspect `httpCode`/`httpResponse` or add a notification when diagnosing errors.
10. Save and enable the macro.

The equality check prevents an older upload from erasing a newer pending reply.
The pending slot intentionally keeps the latest balance observation, rather than
an audit history of every no-balance reply. The 15-minute trigger performs no
HTTP request when the slot is empty. It never sends an SMS.

## 6. Test once

1. Manually send `2162264` to `137004` from the configured SIM.
2. On a no-balance reply, the app should show **No outstanding balance** with
   the date, preserve its estimate, and leave `electricityBillMonth` unchanged.
3. On a positive reply, `electricityBillMonth` should become the current
   year/month. The matching unpaid month's amount should update in the app,
   without advancing the 25th or adding a payment or spending transaction.
4. Confirm `httpCode = 200` and `electricityPendingPayload` becomes empty.
5. Turn off internet briefly for a real reply: the pending payload should
   remain until connectivity returns and the uploader runs successfully.
6. Refresh another device to confirm the same bill amount. Connected clients
   also refresh on the existing Pusher document invalidation.

Do not use **Test Actions** on the request macro to check its constraints:
running actions directly can bypass them and send a real SMS.

## Backend behavior and troubleshooting

- Both `POST /api` (`x-sms-secret`) and the Android relay's `POST /api/kotlin`
  (`x-mobile-secret`) dispatch electricity replies to the same implementation.
- Positive replies update only the explicitly linked active monthly MNT bill
  whose oldest unpaid due date is in the received SMS's month, in Mongolia time.
  The date, recurrence, and autopay settings stay as configured. The last known
  amount remains the estimate for later months until another positive reply.
- A utility balance is total outstanding debt; the reply does not identify an
  invoice/service period. It cannot prove a payment occurred or split arrears.
  An inquiry never marks a bill paid. The existing bank debit flow can do that.
- A delayed reply from October cannot reprice November after October is paid.
  Retried or older observations do not rewrite the document or broadcast another
  invalidation. Identical message text in a later month is a new observation.
- Saves use the existing locked/CAS document mutation and persist before Pusher
  invalidation. Coordinator delivery failures remain queued for retry. No utility
  details, account code, or long SMS body are added to compact public events.
- `400`: malformed reply, wrong sender, or missing/invalid receive timestamp.
- `401`: wrong `x-sms-secret`.
- `422`: the code has no unique linked active monthly MNT bill. Fix the bill
  configuration and run the pending uploader again.
- `503`: server storage or SMS authentication has not been configured.
- `200` with `updatedBill: false`: the observation was accepted but did not
  change the amount (for example, no balance, a duplicate, or a different month).

References: [MacroDroid variables and JSON output](https://macrodroidforum.com/wiki/index.php?mobileaction=toggle_view_desktop&title=Variables),
[SMS Received](https://macrodroidforum.com/wiki/index.php?mobileaction=toggle_view_desktop&title=Trigger%3A_SMS_Received),
[HTTP Request](https://macrodroidforum.com/wiki/index.php/Action%3A_HTTP_Request),
[System time](https://macrodroidforum.com/wiki/index.php?mobileaction=toggle_view_desktop&title=Magic_text%3ASystem_time).
