# OMP Turn Timestamps

A native [Oh My Pi](https://omp.sh) plugin that records timing at the OMP turn boundary and can optionally record each tool execution from `tool_call` to `tool_result`.

On OMP 19.4.9, the plugin uses the public transcript presenter to add timing rows to a compact tool summary:

```text
Bash  printf 'hello\n'
  ◷ 2026-10-03
  turn 21:47:10–21:47:12 (2s)
  tool 21:47:12.103–21:47:12.792
```

Expand the card to see OMP's original detailed output (`Ctrl+O` in the terminal). Calls without timing keep their normal presentation.

`showTurnTiming` is enabled by default. On a tool-bearing turn, the turn range and its elapsed time are attached to the last completed tool card. `showToolTiming` is optional and adds the tool's absolute start/end clock to that tool's own card. OMP already renders the tool elapsed duration, so the plugin deliberately does not repeat the tool duration unless `showToolDuration` is enabled.

The presenter changes only the display. It does not modify tool output or inject timing into model context. If a turn has no tool card, its timing is recorded as session metadata only.

Structured timing records are also stored as session metadata and are used to restore in-card timing after session resume:

- `omp-turn-timestamps.turn`
- `omp-turn-timestamps.tool` when tool timing is enabled

## Install

Install directly from GitHub:

```bash
omp plugin install github:hypn4/omp-turn-timestamps
```

Enable OMP's transcript presenters to show the timing rows (this setting applies to all installed presenters). When it is off, the plugin still records timing metadata.

```bash
omp config set extensionRenderers.transcriptPresenters true
```

Restart OMP sessions that were already running before installing or upgrading the plugin. Version 0.5 targets OMP 19.4.9; older hosts without `registerTranscriptPresenter` need v0.4.2.

## Configuration

Inspect the plugin settings:

```bash
omp plugin config list omp-turn-timestamps
```

Turn timing is enabled by default:

```bash
omp plugin config set omp-turn-timestamps showTurnTiming true
```

Per-tool timing is disabled by default. Enable it with:

```bash
omp plugin config set omp-turn-timestamps showToolTiming true
```

Tool timestamps use millisecond precision by default. Toggle it independently:

```bash
omp plugin config set omp-turn-timestamps showToolMilliseconds true
omp plugin config set omp-turn-timestamps showToolMilliseconds false
```

Tool elapsed duration is hidden by default because OMP already shows `Wall`. Enable the explicit parenthesized duration when desired:

```bash
omp plugin config set omp-turn-timestamps showToolDuration true
omp plugin config set omp-turn-timestamps showToolDuration false
```

With both options enabled, the tool portion renders like:

```text
tool 21:47:12.103–21:47:12.792 (689ms)
```

The settings are read at each `turn_start`, so a changed setting takes effect on the next turn.

OMP's built-in per-turn usage row can also be enabled independently:

```yaml
display:
  showTokenUsage: true
  showTurnTime: true
```

or:

```bash
omp config set display.showTokenUsage true
omp config set display.showTurnTime true
```

## Development

```bash
bun test
```

For local plugin development from this repository:

```bash
omp plugin link .
```

## License

MIT
