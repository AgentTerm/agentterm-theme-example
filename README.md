# Dusk theme (example)

An AgentTerm plugin with one dark theme, Dusk: violet-grey surfaces with an amber accent, for the interface, the terminal and the editor. It shows the `themes` contribution. No plugin code runs.

## Palette

| Role | Key | Colour |
| --- | --- | --- |
| Window background | `bg` | `#17161f` |
| Sidebar | `side` | `#1c1b26` |
| Panels | `panel` | `#191821` |
| Tiles, hover | `tile` | `#24222f` |
| Rules | `line` | `#353344` |
| Secondary text | `muted` | `#aaa7ba` |
| Text | `ink` | `#e8e5f0` |
| Accent, focus | `accent` | `#e9b872` |
| Errors | `red` | `#f2918c` |
| Success | `green` | `#93d6a4` |

The four surfaces are one hue at four lightness steps. The terminal's sixteen colours and the editor's seven reuse the same amber, red and green, and add a blue, a violet and a teal at a similar lightness so no colour shouts.

## Contrast

WCAG 2 contrast ratios, computed from the sRGB values. The targets were 7:1 for text and 4.5:1 for secondary text.

| Foreground | on `bg` | on `side` | on `panel` | on `tile` |
| --- | --- | --- | --- | --- |
| `ink` | 14.43 | 13.69 | 14.15 | 12.56 |
| `muted` | 7.64 | 7.25 | 7.49 | 6.65 |
| `accent` | 9.88 | 9.37 | 9.69 | 8.60 |
| `red` | 7.86 | 7.46 | 7.71 | 6.84 |
| `green` | 10.59 | 10.04 | 10.38 | 9.22 |

Terminal, on `#17161f`: foreground `#e4e1ec` 13.90. Normal colours 1–7: 7.86, 10.59, 9.88, 8.50, 8.44, 10.07, 10.70. Bright colours 9–15: 9.61, 12.39, 11.89, 10.63, 10.66, 11.98, 16.01. Bright black (`#85829a`, used for dim text) 4.83. Black (`#24222f`) is 1.15 by design: it is a background colour.

Editor, on `#191821`: variable 14.15, string 10.38, type 9.88, number 9.69, function 8.34, keyword 8.28, comment (`#8d8aa0`, secondary) 5.26.

The theme has been checked by calculation only. It has not been seen in a running AgentTerm, because theme support is not released yet.

## Use it as a repository

This directory is laid out as a repository root: `plugin/` is what ships, `tools/` and `.github/workflows/` are the same as in the [plugin template](https://github.com/AgentTerm/agentterm-plugin-template). Copy it as it is into a new repository named `agentterm-theme-example`, replace `AgentTerm` in `plugin/agentterm-plugin.json` with the owner, then:

```sh
node tools/validate.mjs plugin
node tools/pack.mjs plugin dist
git tag v1.0.0 && git push origin v1.0.0
```

MIT licence. 中文：这个目录按仓库根目录组织，原样拷进名为 `agentterm-theme-example` 的新仓库，把清单里的 `AgentTerm` 换成所有者即可校验、打包、打标签发布。
