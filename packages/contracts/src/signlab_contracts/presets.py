"""Named starting points for #76. Names and model choices are outside recipe identity."""

from .features import FeaturePlan, Group


def presets() -> dict[str, FeaturePlan]:
    local = Group(kind="desktop-v2")
    second = Group(kind="desktop-v2", hand="secondary")
    image = Group(kind="position", points=("primary.0",))
    body = Group(
        kind="position", points=("primary.0",), reference="shoulders", scale="shoulder-width"
    )
    arms = Group(
        kind="position",
        points=("pose.11", "pose.12", "pose.13", "pose.14"),
        reference="shoulders",
        scale="shoulder-width",
    )
    other = Group(
        kind="position", points=("secondary.0",), reference="shoulders", scale="shoulder-width"
    )
    face = tuple(
        Group(
            kind="position",
            points=("primary.0", "secondary.0"),
            reference=p,
            scale="shoulder-width",
        )
        for p in ("pose.0", "pose.9", "pose.10")
    )

    def motion(group: Group) -> tuple[Group, Group]:
        return group, Group.model_validate({**group.model_dump(), "derivative": 1})

    one = (local, *motion(body), *motion(arms))
    both = (*one, second, *motion(other))
    choices = {
        "v1": (Group(kind="desktop-v1"),),
        "A": (local,),
        "A-image": (local, *motion(image)),
        "A-body": (local, *motion(body)),
        "A-arms": one,
        "B": (local, second),
        "C": both,
        "D": (*both, *face),
        "C-distance": (
            *both,
            *motion(
                Group(kind="distance", points=("primary.0", "secondary.0"), scale="shoulder-width")
            ),
        ),
        "C-torso": (
            *both,
            *motion(
                Group(
                    kind="position",
                    points=("pose.11", "pose.12", "pose.23", "pose.24"),
                    reference="torso",
                    scale="shoulder-width",
                )
            ),
        ),
    }
    plans = {name: FeaturePlan(groups=groups) for name, groups in choices.items()}
    for side, elbow, wrist in (("left", 13, 15), ("right", 14, 16)):
        orientation = Group(
            kind="orientation",
            points=(
                f"pose.{elbow}",
                f"pose.{wrist}",
                "primary.0",
                "primary.9",
            ),
        )
        plans[f"A-forearm-{side}"] = FeaturePlan(
            primary="left" if side == "left" else "right",
            groups=(*one, *motion(orientation)),
        )
    return plans
