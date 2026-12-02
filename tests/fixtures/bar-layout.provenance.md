# Bar layout descriptor fixtures provenance

Both files are the byte output of the REAL emitter, not hand-written samples.

## `bar-layout.json` — the v1 bar-only artifact (REQ-014)

Generated from `ags-bar` v0.6.41 (`8d621cc`) with the bar's pure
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

This artifact has no `panels`/`state`: it is the descriptor the workbench read
before the panel inventory existed, and it keeps the v1 single-panel path
pinned.

## `bar-layout-panels.json` — the v0.6.43 inventory artifact (REQ-015)

Generated from `ags-bar` v0.6.43 (`3026a206c692e17d6d178a66c71c11fc39a45207`)
with the bar's pure `buildDescriptor` and the bar's own shared fixture state
(`tests/ts/fixtures/layout-state.ts`), the state the bar's panel-inventory suite
asserts against:

```bash
cd ../ags-bar
git checkout v0.6.43
node --input-type=module -e '
import { buildDescriptor } from "./bar/layout-table.ts";
import { sampleLayoutState } from "./tests/ts/fixtures/layout-state.ts";
import fs from "node:fs";
fs.writeFileSync(
  "/tmp/opencode/bar-layout-panels.json",
  JSON.stringify(buildDescriptor(sampleLayoutState()), null, 2) + "\n",
);
'
```

The result carries the ten-panel inventory in the bar's declared order
(`panel-settings`, `panel-settings-wifi`, `panel-settings-bluetooth`,
`panel-wifi-popup`, `panel-bluetooth-popup`, `panel-battery-popup`,
`panel-audio`, `panel-tray`, `panel-audio-settings`, `panel-wifi-speedtest`) and
the `state` snapshot (`settingsOpen`/`audioOpen`/`audioSettingsOpen` true,
`wifiOpen`/`bluetoothOpen`/`batteryOpen`/`trayOpen`/`wifiSpeedtestOpen` false,
plus the `batteryPresent`/`powerVariantCount` conditions). The workbench starts
with its OWN empty open stack; the snapshot describes the live desktop, not the
mirror.

Every `panels[].trigger.nodeId` is the bar's layout-table id or an id inside
another panel (`panel-wifi`, `panel-bluetooth`, `panel-audio-gear`,
`panel-wifi-popup-gear`). Since `ags-bar` v0.7.0 the six bar-level trigger ids
are identical to the emitted `bar[].slot` ids (`bar-settings`, `bar-network`,
`bar-bluetooth`, `bar-battery`, `bar-audio`, `bar-media`); this fixture carries
those v0.7.0 ids (Evidence: `ags-bar` v0.7.0 `bar/layout-table.ts` PANEL_TABLE
`trigger.nodeId`). There is no alias table. The live descriptor is read for
state/selection only since REQ-019; structure comes from the app manifests, and
the descriptor's trigger ids remain the identity seam the bar emits.

The fixture's panel shape/state is still the recorded v0.6.43 emitter output;
only the six bar-level trigger ids were normalized to the v0.7.0 identity so the
fixture matches the descriptor the current bar emits.

The missing corpus templates the fixture's canvas exercises were copied from
`dotfiles-assets` v1.2.0 (`git show v1.2.0:icons/templates/...`), the same tag
the corpus snapshot came from.
