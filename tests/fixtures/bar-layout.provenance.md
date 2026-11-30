# Bar layout descriptor fixture provenance

`bar-layout.json` is the byte output of the REAL emitter, not a hand-written
sample. It was generated from `ags-bar` v0.6.41 (`8d621cc`) with the bar's pure
`buildDescriptor` (the same table that renders the bar):

```bash
cd ../ags-bar
node --input-type=module -e '
import { buildDescriptor } from "./bar/layout-table.ts";
import fs from "node:fs";
const state = {
  clock: "20:14",
  media: { enabled: true, playing: 0 },
  tray: { count: 0 },
  recording: { active: false },
  battery: { isPresent: true, percentage: 75, charging: false, timeToEmpty: 11400, timeToFull: 0 },
  audio: { present: true, indicators: { output: { muted: false, level: 0.62, variant: "medium" }, mic: { live: false, variant: "on" } } },
  network: { kind: "wifi", strength: 80, connected: true, powered: true },
  bluetooth: { powered: true },
  panel: {
    wifi: { enabled: true, phase: "ready", connected: true, ssid: "garuda-5G", strength: 80 },
    bluetooth: { powered: true, connected: true, alias: "Garuda Buds", name: "Garuda Buds", battery: 75 },
    volume: { muted: false, level: 0.62 },
  },
};
fs.writeFileSync("bar-layout.json", JSON.stringify(buildDescriptor(state), null, 2) + "\n");
'
```

The state snapshot is the ordinary running bar: media present but idle, no tray
items, no recording, audio output present, Wi-Fi + Bluetooth connected. The
resulting bar is the real render order (`workspaces`, `clock`, then the end
cluster) with the real settings-panel MainView rows (`Wi-Fi`, `Bluetooth`,
`Hyprmod`, `Display`, `Sound`).

The missing corpus templates the fixture's canvas exercises were copied from
`dotfiles-assets` v1.2.0 (`git show v1.2.0:icons/templates/...`), the same tag
the corpus snapshot came from.
