# Changelog

All notable changes to Glidepath are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Three modes: Budget, Runway and FIRE.
- FIRE mode: Lean FI and FI targets, a growth projection chart, and a savings-rate tile.
- Runway mode: budget plan with a monthly cap and a cash forecast with two scenarios.
- Budget tab: month against budget per category, with yearly bills tracked over 12 months.
- Friends/Family/Gifts category for birthdays, family events and presents.
- CSV import with delimiter and number-format detection; auto-tagging with learned rules.
- Monthly breakdown, recurring commitments, top expenses, where-to-cut.
- Backup and restore to a JSON file.
- Agent tools (experimental, `js/agent-tools.js`): read-only questions about your money for AI agents, from totals to single transactions. Includes transaction search, grouped summaries (by category, merchant, month, week, weekday and more), runway and FIRE forecasts with what-ifs, and Markdown tables for charts. Available through WebMCP in the page and through a local stdio MCP server (`mcp/server.mjs`) that reads a backup.
- Error notices instead of alerts: import, restore and storage failures explain what went wrong, with a "Report a bug" link. Uncaught errors are caught and reported the same way.
- Footer with source and bug-report links.
- MIT license.

### Changed
- Backups are saved as `glidepath-backup.json`.
- Renamed from "expense" to Glidepath.
