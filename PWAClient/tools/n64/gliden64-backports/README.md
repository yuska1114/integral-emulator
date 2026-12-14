# Pinned GLideN64 backports

Base lab commit: a50654c. Fixed EmulatorJS core: 4a3925d2861f17719586dffb178c1dd5339d3a68.

`series.json` records ordered upstream commits, source URLs, original patch hashes, applied patch hashes, stage source hashes and excluded files. `upstream/` contains the exact published mail patches. `adapted/` contains only the necessary RDRAM-size adjustment for e410f16. These original notices and authorship are preserved.

Stage 1: 4d297aa → 4abd459 → 7462429 → 47473c2 → 0f61a13.

Stage 2 adds: 068a5ff → e410f16.

7f2a9c7 is intentionally excluded. BufferedDrawer.cpp/.h must remain byte-identical to the fixed core. Existing review-only files under `../gliden64-safety/` are not part of this series and its review/reproducer script is never invoked by the build or validation commands.

The only upstream adaptation is three RSP_LoadMatrix guards (generic, X86 and Neon): the final valid RDRAM address is inclusive, so a 64-byte range requires a difference of at least 63, rather than 64. The existing address > RDRAMSize check is retained to avoid subtraction underflow. No matrix conversion, return/caller behavior, shader, memory budget or renderer option is otherwise changed.

`scripts/patch.py` applies the series after existing lab patches. Default stage is 2; `GLIDEN64_BACKPORT_STAGE=1` selects stage 1 for its build/tests. Reapplication validates the reverse check and final file hashes instead of applying twice. Downgrading an already-patched source tree is refused: use a pristine checkout for staged source replay, or the saved runtime snapshots for manual comparison. The upstream fixed HEAD never moves.
