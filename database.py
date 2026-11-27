from datetime import datetime, timezone
from typing import Any
import uuid

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from config import Config

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS public.conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'Nexora Core',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    model TEXT,
    attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
    ON public.messages (conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_conversations_updated
    ON public.conversations (updated_at DESC);

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
"""


def get_db_connection() -> psycopg.Connection[dict[str, Any]]:
    """Open and return a PostgreSQL connection to Supabase."""
    db_url = Config.DATABASE_URL
    if not db_url:
        raise RuntimeError("DATABASE_URL is not configured in .env.")

    connect_kwargs: dict[str, Any] = {
        "row_factory": dict_row,
        "connect_timeout": 10,
        "prepare_threshold": None,
    }
    if "sslmode=" not in db_url:
        connect_kwargs["sslmode"] = "require"

    return psycopg.connect(db_url, **connect_kwargs)


def init_db() -> None:
    """Ensure required tables and indexes exist in Supabase PostgreSQL."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
        conn.commit()


def parse_uuid(value: Any) -> uuid.UUID | None:
    """Safely parse a string into a UUID, returning None if invalid."""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return uuid.UUID(value.strip())
    except ValueError:
        return None


def format_history_group(dt: datetime | None) -> str:
    """Bucket a timestamp into sidebar history group labels."""
    if not isinstance(dt, datetime):
        return "Today"
    utc_dt = dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    delta_days = (datetime.now(timezone.utc).date() - utc_dt.date()).days
    if delta_days <= 0:
        return "Today"
    if delta_days == 1:
        return "Yesterday"
    if delta_days <= 7:
        return "Previous 7 Days"
    return "Older"


def _serialize_conversation(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "title": row["title"],
        "model": row["model"],
        "group": format_history_group(row.get("updated_at")),
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        "updated_at": row["updated_at"].isoformat() if row.get("updated_at") else None,
    }


def _serialize_message(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "role": row["role"],
        "text": row["content"],
        "model": row.get("model"),
        "attachments": row.get("attachments") or [],
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
    }


def list_conversations() -> list[dict[str, Any]]:
    """Fetch all saved conversations ordered by most recently updated."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, title, model, created_at, updated_at
                FROM public.conversations
                ORDER BY updated_at DESC
                """
            )
            rows = cur.fetchall()
    return [_serialize_conversation(row) for row in rows]


def get_conversation(conversation_id: str) -> dict[str, Any] | None:
    """Fetch a single conversation by UUID, or None if not found."""
    parsed_id = parse_uuid(conversation_id)
    if parsed_id is None:
        return None

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, title, model, created_at, updated_at
                FROM public.conversations
                WHERE id = %s
                """,
                (parsed_id,),
            )
            row = cur.fetchone()
    return _serialize_conversation(row) if row else None


def get_conversation_messages(
    conversation_id: str, limit: int | None = None
) -> list[dict[str, Any]]:
    """Fetch ordered messages for a conversation."""
    parsed_id = parse_uuid(conversation_id)
    if parsed_id is None:
        return []

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if limit is not None and limit > 0:
                cur.execute(
                    """
                    SELECT id, role, content, model, attachments, created_at
                    FROM (
                        SELECT id, role, content, model, attachments, created_at
                        FROM public.messages
                        WHERE conversation_id = %s
                        ORDER BY created_at DESC
                        LIMIT %s
                    ) AS recent
                    ORDER BY created_at ASC
                    """,
                    (parsed_id, limit),
                )
            else:
                cur.execute(
                    """
                    SELECT id, role, content, model, attachments, created_at
                    FROM public.messages
                    WHERE conversation_id = %s
                    ORDER BY created_at ASC
                    """,
                    (parsed_id,),
                )
            rows = cur.fetchall()
    return [_serialize_message(row) for row in rows]


def get_conversation_with_messages(conversation_id: str) -> dict[str, Any] | None:
    """Fetch a conversation along with all of its messages."""
    conversation = get_conversation(conversation_id)
    if conversation is None:
        return None
    conversation["messages"] = get_conversation_messages(conversation_id)
    return conversation


def save_chat_turn(
    conversation_id: str | None,
    title: str,
    ui_model: str,
    user_text: str,
    assistant_text: str,
    attachments: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Atomically create (if needed) a conversation and persist a user + assistant turn."""
    clean_attachments = attachments if isinstance(attachments, list) else []

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if conversation_id:
                parsed_id = parse_uuid(conversation_id)
                if parsed_id is None:
                    raise ValueError("Invalid conversation ID.")
                cur.execute(
                    """
                    UPDATE public.conversations
                    SET model = %s, updated_at = NOW()
                    WHERE id = %s
                    RETURNING id, title, model, created_at, updated_at
                    """,
                    (ui_model, parsed_id),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO public.conversations (title, model)
                    VALUES (%s, %s)
                    RETURNING id, title, model, created_at, updated_at
                    """,
                    (title, ui_model),
                )

            conv_row = cur.fetchone()
            if conv_row is None:
                raise LookupError("Conversation not found.")

            conv_uuid = conv_row["id"]
            cur.execute(
                """
                INSERT INTO public.messages (conversation_id, role, content, attachments)
                VALUES (%s, 'user', %s, %s)
                """,
                (conv_uuid, user_text, Jsonb(clean_attachments)),
            )
            cur.execute(
                """
                INSERT INTO public.messages (conversation_id, role, content, model)
                VALUES (%s, 'assistant', %s, %s)
                """,
                (conv_uuid, assistant_text, ui_model),
            )
        conn.commit()

    return _serialize_conversation(conv_row)


def delete_conversation(conversation_id: str) -> bool:
    """Delete a conversation and its messages. Returns True if a row was deleted."""
    parsed_id = parse_uuid(conversation_id)
    if parsed_id is None:
        return False

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM public.conversations WHERE id = %s",
                (parsed_id,),
            )
            deleted = cur.rowcount > 0
        conn.commit()
    return deleted


def clear_all_conversations() -> None:
    """Remove all saved conversations and messages."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM public.conversations")
        conn.commit()
