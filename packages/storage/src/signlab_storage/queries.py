"""The API role reads bounded metadata projections. No artifact provider or file I/O."""

from typing import Any, Literal
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

Resource = Literal["runs", "datasets", "artifacts", "reports"]
VIEWS = {
    "runs": ("run_summary", "id"),
    "datasets": ("dataset_summary", "preprocessing_id"),
    "artifacts": ("artifact_summary", "id"),
    "reports": ("reviewed_report", "id"),
}


def read(
    resource: Resource,
    limit: int,
    after: UUID | str | None = None,
    *,
    detail: UUID | str | None = None,
    status: str | None = None,
    model: str | None = None,
    search: str | None = None,
) -> list[dict[str, Any]]:
    view, column = VIEWS[resource]
    key = sql.Identifier("v", column)
    fields = sql.SQL("v.*")
    extra = sql.SQL("")
    conditions: list[sql.Composable] = [sql.SQL("true")]
    params: list[object] = []
    if resource == "reports" and detail is None:
        fields = sql.SQL("v.id, v.name, v.format, v.sha256, v.scope")
    if detail is not None:
        conditions.append(sql.SQL("{} = %s").format(key))
        params.append(detail)
        if resource == "runs":
            fields = sql.SQL("v.*, e.metrics, e.validity, e.source_revision, e.source_sha256")
            extra = sql.SQL("JOIN run_evidence e ON e.id = v.id")
    if after is not None:
        conditions.append(sql.SQL("{} > %s").format(key))
        params.append(after)
    if status is not None:
        conditions.append(sql.SQL("v.status = %s"))
        params.append(status)
    if model is not None:
        conditions.append(sql.SQL("v.model_key = %s"))
        params.append(model)
    if search:
        conditions.append(
            sql.SQL(
                "strpos(lower(concat_ws(' ', v.display_name, v.record_id, v.source_run_id)), lower(%s)) > 0"
            )
        )
        params.append(search)
    query = sql.SQL("SELECT {} FROM {} v {} WHERE {} ORDER BY {} LIMIT %s").format(
        fields, sql.Identifier(view), extra, sql.SQL(" AND ").join(conditions), key
    )
    with psycopg.connect(
        row_factory=dict_row,
        connect_timeout=3,
        options="-c default_transaction_read_only=on -c statement_timeout=3000",
    ) as db:
        return db.execute(query, [*params, limit]).fetchall()
