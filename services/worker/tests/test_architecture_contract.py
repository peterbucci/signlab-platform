"""Check the Studio export and strict classifier settings without loading a runtime."""

import json

import pytest
from pydantic import ValidationError
from signlab_contracts.architectures import (
    TARGET,
    Encoder,
    Mamba,
    generated,
    parse_architecture,
    presets,
)


def test_studio_exports_are_current_and_round_trip_all_presets() -> None:
    for name, content in generated().items():
        assert (TARGET / name).read_bytes() == content.encode("utf-8"), name
    choices = presets()
    assert tuple(choices) == (
        "dense-459-v1",
        "tcn-439-v1",
        "lstm-417-v1",
        "cnn-transformer-v1",
        "transformer-v1",
        "mamba-v1",
        "gru-v1",
    )
    expanded = json.loads((TARGET / "presets.json").read_bytes())
    assert expanded.keys() == choices.keys()
    for key, settings in choices.items():
        assert settings.model_dump() == expanded[key]
        assert parse_architecture(json.dumps(expanded[key]).encode()) == settings
        assert parse_architecture(json.dumps({"id": key}).encode()) == settings


def test_custom_settings_are_frozen_and_survive_serialization() -> None:
    custom = parse_architecture(b'{"id":"mamba-v1","state_size":12,"expansion":3}')
    assert isinstance(custom, Mamba)
    assert (custom.width, custom.state_size, custom.expansion) == (48, 12, 3)
    assert parse_architecture(custom.model_dump_json().encode()) == custom
    with pytest.raises(ValidationError, match="frozen"):
        custom.expansion = 4
    encoder = parse_architecture(b'{"id":"cnn-transformer-v1","width":60,"heads":5}')
    assert isinstance(encoder, Encoder) and encoder.width // encoder.heads == 12


@pytest.mark.parametrize(
    "raw",
    [
        b'{"id":"mamba"}',
        b'{"id":"mamba-v2"}',
        b'{"id":"dense-459-v1","state_size":8}',
        b'{"id":"lstm-417-v1","dropout":0.5}',
        b'{"id":"tcn-439-v1","dilations":[1,2,4]}',
        b'{"id":"mamba-v1","weights":"run-000459"}',
        b'{"id":"mamba-v1","implementation":"cuda"}',
        b'{"id":"mamba-v1","state_size":0}',
        b'{"id":"mamba-v1","expansion":5}',
        b'{"id":"mamba-v1","kernel_size":true}',
        b'{"id":"mamba-v1","dt_rank":2.0}',
        b'{"id":"gru-v1","width":65536}',
        b'{"id":"gru-v1","depth":"2"}',
        b'{"id":"gru-v1","heads":1}',
        b'{"id":"gru-v1","dropout":NaN}',
        b'{"id":"gru-v1","dropout":true}',
        b'{"id":"transformer-v1","dropout":1}',
        b'{"id":"transformer-v1","heads":3}',
        b'{"id":"cnn-transformer-v1","width":10,"heads":4}',
        b'{"id":"cnn-transformer-v1","convolution":false}',
        b'{"id":"gru-v1","id":"mamba-v1"}',
        b'{"id":"mamba-v1","depth":1,"depth":2}',
        b"[" * 2000 + b"]" * 2000,
        b" " * 4096 + b"{}",
    ],
)
def test_unsupported_ignored_or_ambiguous_settings_fail(raw: bytes) -> None:
    with pytest.raises(ValueError):
        parse_architecture(raw)
