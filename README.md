# Glidepath

**Budgeting that never sees your bank data.** Drop in your bank's CSV export. Glidepath categorises it, shows where the money goes, and answers one of three questions:

| Mode | The question it answers |
|---|---|
| **Budget** | Am I on track this month? |
| **Runway** | How long can I fund myself while I work on my own thing? |
| **FIRE** | When does my portfolio cover my spending? |

Everything runs in your browser. Nothing is uploaded. There is no server, no account, no tracking, and the whole app is a few thousand lines of plain JavaScript you can read.

[Run it](#run-it) · [What you get](#what-you-get) · [Supported exports](#supported-bank-exports) · [How it's built](#under-the-hood) · [Report a bug](https://github.com/dfrico/glidepath/issues)

<!-- hero screenshot: docs/screenshots/overview.png (pending) -->

## Run it

Glidepath is static files. Serve the folder with anything and open it:

```
python3 -m http.server 8137
```

Then open http://localhost:8137. (A web server is needed because the app uses ES modules, which browsers block over `file://`.) A hosted version with sample data is on the way.

1. Drop your bank CSV on the page, or click *Import CSV*.
2. Known merchants are tagged automatically and the Overview opens.
3. Go to *Transactions*, filter to *Untagged only*, and tag the rest. With *Learn* on, tagging one row tags every other row from the same partner and remembers the rule for next time.

Re-import later and existing tags are kept. Rows are matched by content, so importing the same file twice creates no duplicates.

## What you get

**Overview** is the insights page.
- Headline numbers: average income, spend, net (or savings rate in FIRE mode), and your essentials minimum per month.
- Monthly breakdown: a category-by-month grid shaded by amount, with a per-month average. Untick a month (your wedding, a move) to keep it out of the averages.
- Recurring commitments: payments that repeat most months, with their yearly cost. Optional ones are flagged as your easiest savings.
- Top single expenses and where to cut: your biggest one-offs and your biggest optional costs per month.
- Plus the cards for your mode, below.

**Budget** answers "am I on track this month?". Pick a month, see a donut of where the money went and one bar per category filled to the share of its budget spent. Bars past full turn red. Yearly bills (property tax, car insurance) are tracked over 12 months with a likely due date, and count as their monthly set-aside so one bill doesn't wreck the month.

**Categories** holds the controls: essential or not, annual or not, a fixed monthly override, ignore (so transfers to savings don't count as spending), and the auto-tag rules the app has learned.

**Transactions** is the list, newest first, with filter, search and fast tagging. It shows the last three months by default to stay fast; every month still counts in the averages.

**Backup and restore** save everything, data and tags, to one JSON file. Your tagging work is the valuable part; this protects it.

**Ask an AI assistant** (experimental). Read-only tools let an AI agent answer questions about your money, from totals ("how much on groceries per month this year?") to single payments ("what was the €89 charge in March?"), and return tables a terminal agent can draw as charts. They work in the browser through WebMCP, or from a terminal agent through a small local MCP server. See [Ask an AI about your numbers](#ask-an-ai-about-your-numbers).

## The three modes

Pick a mode in the top bar. It decides what Overview shows and where the Budget tab's numbers come from. Your inputs are kept when you switch.

### Budget

Keep spending on track. Each category's budget is its typical-month figure (or your override), and the Budget tab compares each month against it.

### Runway

A founder's runway: make your cash last while you work on your own thing.

- **Budget plan**: enter your cash, how many months you want it to last, and any expected income (freelance work, a severance, a part-time gig) and how long it lasts. You get a monthly spending cap, your essentials floor, the room left for optional spend, and a verdict: within budget, or cut €X per month.
- **Cash forecast**: a month-by-month balance for two scenarios, essentials only and your current plan, showing the exact month each runs out. Toggle categories and watch cuts turn into months.
- The Budget tab then budgets against the plan's cap: essentials keep their typical figure, and optional categories share what's left in proportion to their usual spend.

### FIRE

Grow your investments toward financial independence.

- Enter what you have invested, what you add per month (defaults to your historical average net), a real yearly return and a withdrawal rate.
- You get two targets, **Lean FI** (a portfolio that pays for your essentials) and **FI** (one that pays for your typical spend), and a chart of your portfolio growing toward them with the month each is reached.
- **Mortgage end date**: enter the first month your mortgage is no longer paid and both targets step down from then on — the chart shows the drop, and the card tells you when your portfolio covers the post-mortgage spend.
- The net tile becomes your savings rate.

## Supported bank exports

Any CSV with an amount column works. Delimiters (tab, semicolon, comma) and European number formats (`1.234,56`) are detected automatically. These columns are recognised when present:

| Column header | Used for |
|---|---|
| `Amount (EUR)` or `Amount` | the transaction amount (required) |
| `Booking date`, `Value date` | the month it belongs to |
| `Partner name` | merchant, for auto-tagging and recurring detection |
| `Payment reference`, `Type`, `Account name` | shown in the list, searchable |
| `Partner IBAN`, `Original amount`, `Original currency`, `Exchange rate` | kept for reference |

This is the column set of N26's current export, which is what Glidepath was built against. Mapping another bank's export is a few lines in `js/parse.js`; pull requests with new formats are welcome.

## Ask an AI about your numbers

Glidepath offers read-only tools that an AI agent can call to answer questions about your money and chart the answers. Each one computes from your data when it's called, so the numbers match the app.

| Tool | Answers |
|---|---|
| `get_overview` | Data range, mode, average income and spend, the typical month, savings rate, runway or FIRE outlook. The agent starts here. |
| `search_transactions` | Single payments: by words in merchant or reference, category, dates, amount, money in or out. Paged rows plus totals over every match. |
| `summarize_spending` | Totals grouped by category, merchant, month, quarter, year, week, weekday, day or essential/optional, with the same filters, optionally split into series (e.g. month × category). |
| `get_monthly_spending` | Income, spend, net and savings rate per month, and each category per month. |
| `get_category_budgets` | Every category's monthly budget and how it is set. |
| `get_budget_status` | One month against its budget, as on the Budget tab, with yearly bills. |
| `get_recurring_commitments` | Subscriptions and other repeating payments, with optional ones flagged. |
| `get_top_expenses` | The largest single expenses. |
| `get_forecast` | The runway cash forecast or FIRE growth, month by month, with "what if" inputs that change nothing in the app. |

The figures follow the app's rules: spending is in euros, ignored categories (Savings, One-off) are money moved rather than spent, and averages leave out the months you excluded. Results that suit a chart include a `markdownTable`. An agent that pastes it into its answer gets a chart in terminals that draw tables, such as omp.

**Whatever a tool returns goes to the agent and its model provider.** With a local model, nothing leaves your machine. Nothing is offered until you connect an agent yourself.

### From a terminal agent (omp, Claude Code): the MCP server

`mcp/server.mjs` serves the same tools over stdio. It needs Node 22 or newer and nothing else. It reads a Glidepath backup: in the app click **Backup**, which saves `glidepath-backup.json` to your Downloads folder. The server uses the newest `~/Downloads/glidepath-backup*.json`, or the file you name with `--data <file>` or `GLIDEPATH_DATA`. It re-reads the file when it changes, so clicking Backup again is how the agent sees new data.

For omp, add it to `~/.omp/agent/mcp.json` (every directory) or `.omp/mcp.json` in a project. Use absolute paths if `node` is not on your PATH (for example, under nvm's lazy loading):

```json
{
  "mcpServers": {
    "glidepath": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/glidepath/mcp/server.mjs"]
    }
  }
}
```

For Claude Code: `claude mcp add glidepath -- node /path/to/glidepath/mcp/server.mjs`.

To try the tools without an agent:

```
node mcp/server.mjs --list
node mcp/server.mjs --call summarize_spending '{"groupBy":"month","category":"Groceries"}'
```

### In the browser: WebMCP

The page also registers the tools with [WebMCP](https://webmachinelearning.github.io/webmcp/), so an agent that drives your browser reads the live data on screen, with no backup step. This needs Chromium 149 or newer with WebMCP on: start it with `--enable-features=WebMCP`, or turn on `chrome://flags/#enable-webmcp-testing`. omp's browser tool launches Chrome with WebMCP on by itself. The browser it launches has its own profile, so restore a backup in that window the first time. Elsewhere the app works exactly as before.

## Key numbers

- Minimum / month = sum of essential categories. This is your runway base.
- Runway at essentials only = months your cash lasts at the minimum, counting expected income for as long as it comes.
- Runway at current spend = the same, at your typical monthly spend.
- Avg income / spend / month = historical averages from your data. Ignored categories (savings transfers, one-offs) are left out.
- Budget plan cap = (cash + expected income over the horizon) ÷ target months. Room for optional = cap minus essentials.
- Annual categories = what you paid in the last 12 months ÷ 12.
- Savings rate = average net ÷ average income.
- FI target = yearly spend × 100 ÷ withdrawal rate (4% means 25× your yearly spend). Returns are real, after inflation, so targets stay in today's euros.

## Under the hood

Vanilla ES modules, no framework, no build step, no dependencies. The maths lives in pure modules you can unit-test or read on their own; the views rebuild their panel from one state object.

- `js/parse.js`: CSV parsing, delimiter and number-format detection
- `js/tagging.js`, `js/starter-rules.js`: the auto-tag engine and the starter merchant rules
- `js/budget.js`: budgets, runway and the plan cap
- `js/analysis.js`: the month-by-category matrix, top expenses, recurring detection
- `js/forecast.js`: the cash projection and the FIRE growth projection
- `js/dashboard.js`, `js/budget-view.js`, `js/transactions.js`: the views
- `js/store.js`: everything saved in the browser, plus backup and restore
- `js/agent-tools.js`: the read-only agent tools, and their WebMCP registration
- `mcp/server.mjs`: the same tools as a local MCP server, reading a backup
- `js/defaults.js`: defaults for saved settings
- `js/main.js`: state and wiring

Data is stored in the browser's local storage. Clearing site data clears it, which is why *Backup* exists.

## License

[MIT](LICENSE). Built by [Daniel Fernández](https://dfrico.com).
