# Provenance

The experiment index is derived from Peter Bucci's [SignLab public export v1](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/legacy/export/v1). Its underlying legacy Git identity is `0e630168727e0d526a1f040ce912db26c1cefc72`. The source manifest SHA-256 is `d6423532fa99ac0a0f5499d404cf9a1d6b220ff2eedf145c8abe5ad1e4b4b4c6`.

The Python reader verifies the frozen projection. To compare it with a clean checkout of the pinned SignLab revision next to this one, run `python tools/experiments.py --root ../signlab/docs/legacy/export/v1`. The `bundle` subcommand emits the compressed archive wrapper to standard output. Keep the projection separate from any future live data. No access to the private original checkout is required for this check.

SignLab's [source license](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/LICENSE) covers its code. Participation agreements, model terms and dataset licenses remain separate. No publication or training rights for private artifacts are granted here.

The study results shown on the public site and in Studio come from models trained on [PopSign ASL v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/) by Georgia Institute of Technology and Deaf Professional Arts Network, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). SignLab filtered the clips and derived hand and pose landmarks. See [how the clips were selected](https://github.com/peterbucci/signlab-research/blob/main/data/popsign-dataset.md).
