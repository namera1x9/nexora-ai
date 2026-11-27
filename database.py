from datetime import datetime, timezone
from typing import Any
import uuid

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from config import Config

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'Nexora Core',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.users(id) ON DELETE CASCADE;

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

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
    ON public.conversations (user_id, updated_at DESC);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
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
    """Ensure required tables, columns, and indexes exist in Supabase PostgreSQL."""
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


def _serialize_user(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "email": row["email"],
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
    }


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
    raw_attachments = row.get("attachments") or []
    image_url = None
    user_attachments = []

    if isinstance(raw_attachments, list):
        for item in raw_attachments:
            if isinstance(item, dict) and item.get("kind") == "generated_image":
                image_url = item.get("url")
            else:
                user_attachments.append(item)

    return {
        "id": str(row["id"]),
        "role": row["role"],
        "text": row["content"],
        "model": row.get("model"),
        "attachments": user_attachments,
        "image_url": image_url,
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
    }


def create_user(name: str, email: str, password_hash: str) -> dict[str, Any]:
    """Create a new user account in Supabase PostgreSQL."""
    normalized_email = email.strip().lower()
    clean_name = name.strip()

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO public.users (name, email, password_hash)
                    VALUES (%s, %s, %s)
                    RETURNING id, name, email, created_at
                    """,
                    (clean_name, normalized_email, password_hash),
                )
                row = cur.fetchone()
            conn.commit()
    except psycopg.errors.UniqueViolation as exc:
        raise ValueError("An account with this email already exists.") from exc

    return _serialize_user(row)


def get_user_by_email(email: str) -> dict[str, Any] | None:
    """Fetch a user record (including password_hash) by email."""
    normalized_email = (email or "").strip().lower()
    if not normalized_email:
        return None

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, name, email, password_hash, created_at
                FROM public.users
                WHERE email = %s
                """,
                (normalized_email,),
            )
            row = cur.fetchone()
    if not row:
        return None

    user = _serialize_user(row)
    user["password_hash"] = row["password_hash"]
    return user


def get_user_by_id(user_id: str) -> dict[str, Any] | None:
    """Fetch a public user profile by UUID."""
    parsed_id = parse_uuid(user_id)
    if parsed_id is None:
        return None

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, name, email, created_at
                FROM public.users
                WHERE id = %s
                """,
                (parsed_id,),
            )
            row = cur.fetchone()
    return _serialize_user(row) if row else None


def update_user_name(user_id: str, name: str) -> dict[str, Any] | None:
    """Update a user's display name."""
    parsed_id = parse_uuid(user_id)
    if parsed_id is None:
        return None

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE public.users
                SET name = %s
                WHERE id = %s
                RETURNING id, name, email, created_at
                """,
                (name.strip(), parsed_id),
            )
            row = cur.fetchone()
        conn.commit()
    return _serialize_user(row) if row else None


def list_conversations(user_id: str) -> list[dict[str, Any]]:
    """Fetch all saved conversations belonging to the given user."""
    parsed_user = parse_uuid(user_id)
    if parsed_user is None:
        return []

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, title, model, created_at, updated_at
                FROM public.conversations
                WHERE user_id = %s
                ORDER BY updated_at DESC
                """,
                (parsed_user,),
            )
            rows = cur.fetchall()
    return [_serialize_conversation(row) for row in rows]


def get_conversation(conversation_id: str, user_id: str) -> dict[str, Any] | None:
    """Fetch a single conversation owned by user_id, or None if not found."""
    parsed_id = parse_uuid(conversation_id)
    parsed_user = parse_uuid(user_id)
    if parsed_id is None or parsed_user is None:
        return None

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, title, model, created_at, updated_at
                FROM public.conversations
                WHERE id = %s AND user_id = %s
                """,
                (parsed_id, parsed_user),
            )
            row = cur.fetchone()
    return _serialize_conversation(row) if row else None


def get_conversation_messages(
    conversation_id: str, user_id: str, limit: int | None = None
) -> list[dict[str, Any]]:
    """Fetch ordered messages for a conversation owned by user_id."""
    parsed_id = parse_uuid(conversation_id)
    parsed_user = parse_uuid(user_id)
    if parsed_id is None or parsed_user is None:
        return []

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if limit is not None and limit > 0:
                cur.execute(
                    """
                    SELECT id, role, content, model, attachments, created_at
                    FROM (
                        SELECT m.id, m.role, m.content, m.model, m.attachments, m.created_at
                        FROM public.messages m
                        INNER JOIN public.conversations c ON c.id = m.conversation_id
                        WHERE m.conversation_id = %s AND c.user_id = %s
                        ORDER BY m.created_at DESC
                        LIMIT %s
                    ) AS recent
                    ORDER BY created_at ASC
                    """,
                    (parsed_id, parsed_user, limit),
                )
            else:
                cur.execute(
                    """
                    SELECT m.id, m.role, m.content, m.model, m.attachments, m.created_at
                    FROM public.messages m
                    INNER JOIN public.conversations c ON c.id = m.conversation_id
                    WHERE m.conversation_id = %s AND c.user_id = %s
                    ORDER BY m.created_at ASC
                    """,
                    (parsed_id, parsed_user),
                )
            rows = cur.fetchall()
    return [_serialize_message(row) for row in rows]


def get_conversation_with_messages(
    conversation_id: str, user_id: str
) -> dict[str, Any] | None:
    """Fetch a user's conversation along with all of its messages."""
    conversation = get_conversation(conversation_id, user_id)
    if conversation is None:
        return None
    conversation["messages"] = get_conversation_messages(conversation_id, user_id)
    return conversation


def save_chat_turn(
    user_id: str,
    conversation_id: str | None,
    title: str,
    ui_model: str,
    user_text: str,
    assistant_text: str,
    attachments: list[dict[str, Any]] | None = None,
    assistant_attachments: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Atomically create (if needed) a user's conversation and persist a turn."""
    parsed_user = parse_uuid(user_id)
    if parsed_user is None:
        raise ValueError("Invalid user ID.")

    clean_attachments = attachments if isinstance(attachments, list) else []
    clean_assistant_attachments = (
        assistant_attachments if isinstance(assistant_attachments, list) else []
    )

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
                    WHERE id = %s AND user_id = %s
                    RETURNING id, title, model, created_at, updated_at
                    """,
                    (ui_model, parsed_id, parsed_user),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO public.conversations (user_id, title, model)
                    VALUES (%s, %s, %s)
                    RETURNING id, title, model, created_at, updated_at
                    """,
                    (parsed_user, title, ui_model),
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
                INSERT INTO public.messages (conversation_id, role, content, model, attachments)
                VALUES (%s, 'assistant', %s, %s, %s)
                """,
                (conv_uuid, assistant_text, ui_model, Jsonb(clean_assistant_attachments)),
            )
        conn.commit()

    return _serialize_conversation(conv_row)


def delete_conversation(conversation_id: str, user_id: str) -> bool:
    """Delete a conversation owned by user_id."""
    parsed_id = parse_uuid(conversation_id)
    parsed_user = parse_uuid(user_id)
    if parsed_id is None or parsed_user is None:
        return False

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM public.conversations WHERE id = %s AND user_id = %s",
                (parsed_id, parsed_user),
            )
            deleted = cur.rowcount > 0
        conn.commit()
    return deleted


def clear_all_conversations(user_id: str) -> None:
    """Remove all saved conversations belonging to user_id."""
    parsed_user = parse_uuid(user_id)
    if parsed_user is None:
        return

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM public.conversations WHERE user_id = %s",
                (parsed_user,),
            )
        conn.commit()
