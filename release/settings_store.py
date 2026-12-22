import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from header_branding import BRANDING_LIMITS, DEFAULT_BRANDING
from home_slogans import DEFAULT_SLOGANS, font_catalog_from_slogans
from recommendations import DEFAULT_SETTINGS as DEFAULT_HOME_RECOMMENDATIONS


DEFAULT_ACCENT = "#3249dc"
DEFAULT_SHARE = "market"
DEFAULT_DIRECTORY = "Share-Market/市场部/宣传视频/常用素材/01-平面素材"
DEFAULT_LIBRARY_ID = "main"
DEFAULT_SHARE_ADDRESSES = {
    "market": r"\\10.163.0.55\Share-Market",
    "market-cbr": r"\\192.168.0.50\volume1\Market-Griffin-CBR",
    "market-cds": r"\\192.168.0.50\volume1\Market-Griffin-CDS",
    "market-cm": r"\\share-market-cm.bolegames.com\Market-Deer-CM",
    "market-hz": r"\\192.168.0.50\volume1\Market-Unicorn-HZ",
    "market-mt": r"\\share-market-mt.bolegames.com\Market-Phoenix-MT",
    "market-rd": r"\\share-market-rd.bolegames.com\Market-Panda-RD",
    "market-tu": r"\\192.168.0.50\volume1\Market-SEA-TU",
    "marketcd": r"\\10.211.0.211\volume4\Share-MarketCD",
    "project": r"\\10.163.0.56\volume2\Share-market",
    "theme": r"\\10.163.0.55\volume3\Share-Market-Theme",
}
DATA_DIR = Path(os.environ.get("APP_DATA_DIR", "./data"))
DATABASE = DATA_DIR / "asset-settings.sqlite3"


def legacy_library(share, directory):
    return {"id": DEFAULT_LIBRARY_ID, "type": "library", "parent": None,
            "label": directory.rsplit("/", 1)[-1] or share,
            "share": share, "directory": directory}


def initial_settings():
    viewers = sorted({
        address.strip().lower()
        for address in os.environ.get("ASSET_VIEWERS", "").split(",")
        if address.strip()
    })
    return {
        "share": DEFAULT_SHARE,
        "directory": DEFAULT_DIRECTORY,
        "viewers": viewers,
        "viewAccess": {"departments": [], "rules": {}},
        "shareAddresses": dict(DEFAULT_SHARE_ADDRESSES),
        "admins": [],
        "revision": 0,
        "accent": DEFAULT_ACCENT,
        "branding": dict(DEFAULT_BRANDING),
        "homeSlogans": DEFAULT_SLOGANS,
        "homeSloganFonts": [],
        "homeRecommendations": dict(DEFAULT_HOME_RECOMMENDATIONS),
        "navigation": [legacy_library(DEFAULT_SHARE, DEFAULT_DIRECTORY)],
    }


def columns(connection):
    return {column[1] for column in connection.execute("PRAGMA table_info(settings)")}


def read_settings(connection):
    existing_columns = columns(connection)
    if not existing_columns:
        return initial_settings()
    share_column = "share_id" if "share_id" in existing_columns else "NULL"
    navigation_column = "navigation" if "navigation" in existing_columns else "NULL"
    accent_column = "accent" if "accent" in existing_columns else "NULL"
    admin_column = "admin_emails" if "admin_emails" in existing_columns else "NULL"
    branding_column = "branding" if "branding" in existing_columns else "NULL"
    access_column = "view_access" if "view_access" in existing_columns else "NULL"
    addresses_column = "share_addresses" if "share_addresses" in existing_columns else "NULL"
    slogans_column = "home_slogans" if "home_slogans" in existing_columns else "NULL"
    fonts_column = "home_slogan_font_catalog" if "home_slogan_font_catalog" in existing_columns else "NULL"
    counts_column = "home_recommendations" if "home_recommendations" in existing_columns else "NULL"
    row = connection.execute(
        f"SELECT directory, viewers, revision, {share_column}, {navigation_column}, {accent_column},"
        f" {admin_column}, {branding_column}, {access_column}, {addresses_column}, {slogans_column},"
        f" {fonts_column}, {counts_column}"
        " FROM settings WHERE id = 1"
    ).fetchone()
    if row is None:
        return initial_settings()
    directory, viewers, revision, share, navigation, accent, admins, branding, access, addresses, slogans, fonts, counts = row
    slogans = json.loads(slogans) if slogans else DEFAULT_SLOGANS
    share = share or DEFAULT_SHARE
    return {
        "share": share,
        "directory": directory,
        "viewers": json.loads(viewers),
        "viewAccess": json.loads(access) if access else {"departments": [], "rules": {}},
        "shareAddresses": {**DEFAULT_SHARE_ADDRESSES, **(json.loads(addresses) if addresses else {})},
        "admins": json.loads(admins) if admins else [],
        "revision": revision,
        "accent": accent or DEFAULT_ACCENT,
        "branding": {**DEFAULT_BRANDING, **(json.loads(branding) if branding else {})},
        "homeSlogans": slogans,
        "homeSloganFonts": json.loads(fonts) if fonts is not None else font_catalog_from_slogans(slogans),
        "homeRecommendations": {**DEFAULT_HOME_RECOMMENDATIONS, **(json.loads(counts) if counts else {})},
        "navigation": json.loads(navigation) if navigation is not None else [legacy_library(share, directory)],
    }


def load_settings():
    if not DATABASE.is_file():
        return initial_settings()
    with closing(sqlite3.connect(DATABASE)) as connection:
        return read_settings(connection)


def load_branding_media(slot, identity):
    with closing(sqlite3.connect(DATABASE)) as connection:
        return connection.execute(
            "SELECT content_type, content FROM branding_media WHERE slot = ? AND identity = ?",
            (slot, identity),
        ).fetchone()


def save_branding_media(connection, previous, branding, media):
    if not media and not any(previous[slot] and not branding[slot] for slot in BRANDING_LIMITS):
        return
    connection.execute("""
        CREATE TABLE IF NOT EXISTS branding_media (
            slot TEXT PRIMARY KEY,
            identity TEXT NOT NULL,
            content_type TEXT NOT NULL,
            content BLOB NOT NULL
        )
    """)
    for slot in BRANDING_LIMITS:
        if not branding[slot]:
            connection.execute("DELETE FROM branding_media WHERE slot = ?", (slot,))
    for slot, entry in media.items():
        connection.execute("""
            INSERT INTO branding_media VALUES (?, ?, ?, ?)
            ON CONFLICT(slot) DO UPDATE SET identity = excluded.identity,
                content_type = excluded.content_type, content = excluded.content
        """, (slot, *entry))


def load_slogan_font(identity):
    with closing(sqlite3.connect(DATABASE)) as connection:
        return connection.execute(
            "SELECT content_type, content FROM home_slogan_fonts WHERE identity = ?", (identity,),
        ).fetchone()


def save_slogan_fonts(connection, previous, catalog, uploads):
    previous_ids = {font["id"] for font in previous}
    kept_ids = {font["id"] for font in catalog}
    removed = previous_ids - kept_ids
    if not uploads and not removed:
        return
    connection.execute("""
        CREATE TABLE IF NOT EXISTS home_slogan_fonts (
            identity TEXT PRIMARY KEY,
            content_type TEXT NOT NULL,
            content BLOB NOT NULL
        )
    """)
    connection.executemany(
        "INSERT OR IGNORE INTO home_slogan_fonts VALUES (?, ?, ?)",
        [(identity, *entry) for identity, entry in uploads.items()],
    )
    connection.executemany("DELETE FROM home_slogan_fonts WHERE identity = ?", [(identity,) for identity in removed])


def store_settings(navigation, viewers, accent, revision, *, admins=None, branding=None, branding_media=None,
                   view_access=None, share_addresses=None, home_slogans=None, slogan_font_catalog=None, slogan_fonts=None,
                   home_recommendations=None):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DATABASE)) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute("""
            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                directory TEXT NOT NULL,
                viewers TEXT NOT NULL,
                revision INTEGER NOT NULL,
                share_id TEXT NOT NULL DEFAULT 'market',
                navigation TEXT,
                accent TEXT,
                admin_emails TEXT,
                branding TEXT,
                view_access TEXT,
                share_addresses TEXT,
                home_slogans TEXT,
                home_slogan_font_catalog TEXT,
                home_recommendations TEXT
            )
        """)
        existing_columns = columns(connection)
        if "share_id" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN share_id TEXT NOT NULL DEFAULT 'market'")
        if "navigation" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN navigation TEXT")
        if "accent" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN accent TEXT")
        if "admin_emails" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN admin_emails TEXT")
        if "branding" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN branding TEXT")
        if "view_access" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN view_access TEXT")
        if "share_addresses" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN share_addresses TEXT")
        if "home_slogans" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN home_slogans TEXT")
        if "home_slogan_font_catalog" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN home_slogan_font_catalog TEXT")
        if "home_recommendations" not in existing_columns:
            connection.execute("ALTER TABLE settings ADD COLUMN home_recommendations TEXT")
        current = read_settings(connection)
        if current["revision"] != revision:
            return None
        admins = current["admins"] if admins is None else admins
        branding = current["branding"] if branding is None else branding
        view_access = current["viewAccess"] if view_access is None else view_access
        share_addresses = current["shareAddresses"] if share_addresses is None else share_addresses
        home_slogans = current["homeSlogans"] if home_slogans is None else home_slogans
        slogan_font_catalog = current["homeSloganFonts"] if slogan_font_catalog is None else slogan_font_catalog
        if home_recommendations is None:
            home_recommendations = current["homeRecommendations"]
        save_branding_media(connection, current["branding"], branding, branding_media or {})
        save_slogan_fonts(connection, current["homeSloganFonts"], slogan_font_catalog, slogan_fonts or {})
        first = next((item for item in navigation if item["type"] == "library"), current)
        share, directory, next_revision = first["share"], first["directory"], revision + 1
        connection.execute("""
            INSERT INTO settings (id, directory, viewers, revision, share_id, navigation, accent, admin_emails,
                branding, view_access, share_addresses, home_slogans, home_slogan_font_catalog, home_recommendations)
            VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET directory = excluded.directory, viewers = excluded.viewers,
                revision = excluded.revision, share_id = excluded.share_id, navigation = excluded.navigation,
                accent = excluded.accent, admin_emails = excluded.admin_emails, branding = excluded.branding,
                view_access = excluded.view_access, share_addresses = excluded.share_addresses,
                home_slogans = excluded.home_slogans, home_slogan_font_catalog = excluded.home_slogan_font_catalog,
                home_recommendations = excluded.home_recommendations
        """, (directory, json.dumps(viewers), next_revision, share, json.dumps(navigation), accent,
              json.dumps(admins), json.dumps(branding), json.dumps(view_access), json.dumps(share_addresses),
              json.dumps(home_slogans, ensure_ascii=False), json.dumps(slogan_font_catalog, ensure_ascii=False),
              json.dumps(home_recommendations)))
    return {"share": share, "directory": directory, "viewers": viewers, "admins": admins,
            "revision": next_revision, "navigation": navigation, "accent": accent, "branding": branding,
            "viewAccess": view_access, "shareAddresses": share_addresses,
            "homeSlogans": home_slogans, "homeSloganFonts": slogan_font_catalog, "homeRecommendations": home_recommendations}
