# Life interface redesign

## Visual language

The visual anchor is the **Bills coming up** card: a deep, low-contrast surface,
a single thin violet border, compact typography, and a small number of clearly
ranked messages. The same rules now apply to the web hub and Android client.

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| Canvas | `#070B12` | `#F6F7FB` | App background |
| Surface | `#111827` | `#FFFFFF` | Cards and panels |
| Elevated | `#0D1420` | `#F0EFF7` | Segmented controls and nested surfaces |
| Primary | `#A78BFA` | `#7C3AED` | Selection, navigation, focus, and primary actions |
| Border | slate at 14% | ink at 12% | Quiet structure |
| Positive | `#34D399` | `#059669` | Financial gain or healthy status only |
| Warning | `#FBBF24` | `#D97706` | Action needed soon |
| Critical | `#F87171` | `#DC2626` | Overdue, shortfall, or destructive action |

Cards use a 20 px radius, 18–24 px padding, one-pixel borders, restrained
shadows, tabular figures for money, and uppercase 11 px eyebrow labels. Color
is semantic: violet means interaction or selection; amber and red are reserved
for actual warnings.

## Information architecture

### Spend

- The date, title, tracking state, refresh, and expense action remain persistent.
- `Overview` contains the current survival window, forecast, and core daily
  figures.
- `Commitments` contains bills and loans, keeping obligations together.
- `Goals` contains wish planning and explains when a loan temporarily blocks it.
- Budget, trend, category, and recent activity remain in a second compact
  segmented panel so only one dense analysis view is visible at a time.
- Android uses `Overview`, `Plan`, and `Insights` to show the same information in
  a phone-sized hierarchy without a single very long feed.

### Savings

- Current balance and the transfer account stay visible as the two primary
  actions.
- `Overview` contains interest summaries and the projection chart.
- `Forecast`, `Setup`, `Playground`, and `Files` isolate distinct tasks.
- Android keeps the balance visible and splits summary metrics from deposit
  history.

### Bills

- Monthly, upcoming, overdue, and paid totals stay visible at the top.
- `Bills` contains search, filters, quick-add actions, and recurring bill rows.
- `Payment history` contains recorded payments and undo actions.
- Due-soon and overdue colors remain semantic and are not used as decoration.

No persistence, calculations, API contracts, mutations, or user-flow outcomes
were changed by this redesign.
