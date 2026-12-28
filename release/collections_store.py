import hashlib
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from unicodedata import normalize

from hub_user import user_dir
from settings_store import DATA_DIR


def initial_collections():
    return {
        "revision": 0,
        "favorites": [],
        "groups": [],
        "carts": [{"id": "default", "name": "默认购物车", "items": []}],
        "activeCartId": "default",
        "unmergedSequenceFolders": [],
        "importedGroups": {},
    }


class CollectionError(Exception):
    def __init__(self, code, status=400):
        super().__init__(code)
        self.code = code
        self.status = status


def database(email):
    directory = Path(user_dir(email, str(DATA_DIR)))
    identity = hashlib.sha256(email.encode()).hexdigest()
    return directory / f"collections-{identity}.sqlite3"


def read_state(connection):
    row = connection.execute("SELECT payload FROM collection").fetchone()
    state = json.loads(row[0]) if row else initial_collections()
    state.setdefault("unmergedSequenceFolders", [])
    return state


def public_state(state):
    return {key: value for key, value in state.items() if key != "importedGroups"}


def load_collections(email):
    path = database(email)
    if not path.is_file():
        return public_state(initial_collections())
    with closing(sqlite3.connect(path)) as connection:
        connection.execute("CREATE TABLE IF NOT EXISTS collection (payload TEXT NOT NULL)")
        return public_state(read_state(connection))


def change_collections(email, operation_id, apply):
    if not isinstance(operation_id, str) or not re.fullmatch(r"[a-zA-Z0-9-]{16,64}", operation_id):
        raise CollectionError("invalid_collection_request")
    with closing(sqlite3.connect(database(email))) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute("CREATE TABLE IF NOT EXISTS collection (payload TEXT NOT NULL)")
        connection.execute("CREATE TABLE IF NOT EXISTS collection_operations (id TEXT PRIMARY KEY)")
        state = read_state(connection)
        if not connection.execute("INSERT OR IGNORE INTO collection_operations VALUES (?)", (operation_id,)).rowcount:
            return public_state(state)
        apply(state)
        state["revision"] += 1
        connection.execute("DELETE FROM collection")
        connection.execute("INSERT INTO collection VALUES (?)", (json.dumps(state, ensure_ascii=False),))
        return public_state(state)


def named_item(items, identifier, code):
    if not isinstance(identifier, str):
        raise CollectionError("invalid_collection_request")
    item = next((item for item in items if item["id"] == identifier), None)
    if item is None:
        raise CollectionError(code, 404)
    return item


def valid_name(value):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > 60:
        raise CollectionError("invalid_collection_name")
    return value.strip()


def name_key(name):
    return normalize("NFKC", name).casefold()


def unique_name(items, label, current=None):
    name = valid_name(label)
    if any(item["id"] != current and name_key(item["name"]) == name_key(name) for item in items):
        raise CollectionError("duplicate_collection_name", 409)
    return name


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9-]{1,64}", value)


def append_named(records, identifier, name, **fields):
    if not valid_id(identifier) or any(item["id"] == identifier for item in records):
        raise CollectionError("invalid_collection_request")
    records.append({"id": identifier, "name": unique_name(records, name), **fields})


def append_entry(items, entry):
    if not any(item["id"] == entry["id"] for item in items):
        items.append(entry)


def import_records(state, operation):
    groups = state["groups"]
    mapped = state["importedGroups"]
    for group in operation["groups"]:
        old_id, name = group.get("id"), group.get("name")
        if not valid_id(old_id) or old_id in mapped or not isinstance(name, str) or not name.strip() or len(name.strip()) > 60:
            continue
        existing = next((item for item in groups if item["id"] == old_id or name_key(item["name"]) == name_key(name.strip())), None)
        if existing is None:
            append_named(groups, old_id, name)
        mapped[old_id] = existing["id"] if existing else old_id

    for entry in operation["favorites"]:
        group_id = mapped.get(entry.get("groupId"), "")
        entry["groupId"] = group_id if any(group["id"] == group_id for group in groups) else ""
        append_entry(state["favorites"], entry)
    default_cart = next((cart for cart in state["carts"] if cart["id"] == "default"), None)
    target = default_cart or named_item(state["carts"], state["activeCartId"], "cart_missing")
    for entry in operation["items"]:
        append_entry(target["items"], entry)


def selected_ids(data, *, single=False):
    ids = [data.get("id")] if single else data.get("ids")
    if not isinstance(ids, list) or not ids or any(not isinstance(identifier, str) for identifier in ids):
        raise CollectionError("invalid_collection_request")
    return set(ids)


def apply_operation(state, data, available):
    action = data["action"]
    cart_id = data.get("cartId")
    identifier = data.get("id")
    groups = state["groups"]
    favorites = state["favorites"]
    carts = state["carts"]
    if action == "import":
        import_records(state, data)
    elif action == "sequence_folder_set":
        folder_id = data["folderId"]
        folders = state["unmergedSequenceFolders"]
        if data["enabled"]:
            state["unmergedSequenceFolders"] = [identifier for identifier in folders if identifier != folder_id]
        elif folder_id not in folders:
            folders.append(folder_id)
    elif action in {"favorite_add", "favorite_add_many"}:
        entries = [data["entry"]] if action == "favorite_add" else data["entries"]
        group_id = data.get("groupId", "")
        if group_id != "":
            named_item(groups, group_id, "group_missing")
        existing = {item["id"]: item for item in favorites}
        for entry in entries:
            item = existing.get(entry["id"])
            if item is None:
                item = {**entry, "groupId": group_id}
                favorites.append(item)
                existing[item["id"]] = item
            elif "groupId" in data:
                item["groupId"] = group_id
    elif action in {"favorite_remove", "favorite_remove_many"}:
        ids = selected_ids(data, single=action == "favorite_remove")
        state["favorites"] = [item for item in favorites if item["id"] not in ids]
    elif action == "group_create":
        append_named(groups, identifier, data.get("name"))
    elif action == "group_rename":
        group = named_item(groups, identifier, "group_missing")
        group["name"] = unique_name(groups, data.get("name"), identifier)
    elif action == "group_delete":
        state["groups"] = [group for group in groups if group["id"] != identifier]
        for entry in favorites:
            if entry["groupId"] == identifier:
                entry["groupId"] = ""
    elif action == "group_move":
        group_id = data.get("groupId")
        if group_id != "":
            named_item(groups, group_id, "group_missing")
        item = named_item(favorites, identifier, "favorite_missing")
        item["groupId"] = group_id
    elif action == "group_move_many":
        group_id = data.get("groupId")
        if group_id != "":
            named_item(groups, group_id, "group_missing")
        ids = selected_ids(data)
        items = [item for item in favorites if item["id"] in ids
                 and available.get(item["libraryId"]) == item["libraryKey"]]
        if len(items) != len(ids):
            raise CollectionError("favorite_missing", 404)
        for item in items:
            item["groupId"] = group_id
    elif action == "cart_create":
        append_named(carts, cart_id, data.get("name"), items=[])
        state["activeCartId"] = cart_id
    else:
        cart = named_item(carts, cart_id, "cart_missing")
        if action == "cart_select":
            state["activeCartId"] = cart_id
        elif action == "cart_rename":
            cart["name"] = unique_name(carts, data.get("name"), cart_id)
        elif action == "cart_delete":
            remaining = [item for item in carts if item["id"] != cart_id]
            state["carts"] = remaining or initial_collections()["carts"]
            if state["activeCartId"] == cart_id:
                state["activeCartId"] = state["carts"][0]["id"]
        elif action == "cart_clear":
            cart["items"] = []
        elif action in {"cart_add", "cart_add_many"}:
            entries = [data["entry"]] if action == "cart_add" else data["entries"]
            existing = {item["id"] for item in cart["items"]}
            for entry in entries:
                if entry["id"] not in existing:
                    cart["items"].append(entry)
                    existing.add(entry["id"])
        elif action in {"cart_remove", "cart_remove_many"}:
            ids = selected_ids(data, single=action == "cart_remove")
            cart["items"] = [item for item in cart["items"] if item["id"] not in ids]
        elif action == "cart_remove_unavailable":
            cart["items"] = [item for item in cart["items"]
                             if available.get(item["libraryId"]) == item["libraryKey"]]
        else:
            raise CollectionError("invalid_collection_request")
