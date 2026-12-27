# Review the desktop interface

This is the owner review for [#140](https://github.com/peterbucci/signlab-platform/issues/140). Keep
that issue open until it is done on Windows.

Open the source launcher from an up-to-date checkout of `main`. The separate browser stack can still serve an older image. Use **View → Workspace size** to choose 1024 × 768, 1280 × 800, 1440 × 900 or 1920 × 1080. These are target content sizes in logical pixels. Larger targets use Electron zoom to fit the usable display, with possible rounding from Windows scaling. Reset zoom after reviewing. A window resize, unlike a reload, preserves draft state.

- Open a name in Experiments for Dataset, or Resume for the first unfinished stage. View results reopens Registration. The solid stage is the current view. Checks mark completed stages. A blocked next step can open for an explanation. Editing a plan or model does not overwrite stored versions.
- Dataset shows the version and approved use. Save changes and open Extract to register or reuse streams. Inspect the frame coverage and expand a clip for its identifiers. The catalog supplies counts rather than coordinate geometry. Prepare provides the verified transformation preview. Feature plans stores reusable local versions.
- Check the selected run and epoch curves in Train. Evaluate separates a saved report from the setup for another generated protocol. Register summarizes the automatic private registration. Expand **Registered identities** and open **Experiment actions → Data lineage** to verify records after a restart.
- Filter Datasets and Model registry to inspect one record at a time. Compare uses compatible stored reports. Historical validation studies remain available through direct links (`#results`, `#landmarks`, `#grid`). In Jobs & lineage, select a job, switch between key events and all events, and expand attempt and lineage identifiers. Copy only to trusted private destinations.
- In the isolated stack check, the populated browser test traverses the seven stages, seven sidebar destinations and a historical study link at all four sizes after a generated evaluation. This complements Windows testing. Neither CI nor generated scores imply owner acceptance or measured sign recognition accuracy.
