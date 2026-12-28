from hub_user import allowed, directory


def department_path(row):
    value = row.get("dept")
    if not isinstance(value, str):
        return []
    return [part.strip() for part in value.replace("／", "/").split("/") if part.strip()]


def department_keys(source, parts):
    key = source
    for part in parts:
        key += "/" + part
        yield key


def directory_rows(sources, check_email):
    for source in sources:
        rows = directory(source)
        if not isinstance(rows, list):
            yield source, None
            continue
        people = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            email = str(row.get("email", "")).strip().lower()
            if check_email(email):
                people.append({
                    "email": email,
                    "name": str(row.get("name") or email),
                    "department": department_path(row),
                })
        yield source, people


def directory_people(sources, check_email):
    status, people = [], {}
    for source, rows in directory_rows(sources, check_email):
        status.append({"id": source, "available": rows is not None})
        for row in rows or []:
            person = people.setdefault(row["email"], {"email": row["email"], "name": row["name"], "placements": []})
            placement = {"source": source, "department": row["department"]}
            if placement not in person["placements"]:
                person["placements"].append(placement)
    return {"sources": status, "people": sorted(people.values(), key=lambda person: person["email"])}


def visible_navigation(user, settings, sources):
    navigation = settings["navigation"]
    if user["owner"] or allowed(user, settings["admins"]):
        return navigation, True

    access = settings["viewAccess"]
    default = {"viewers": settings["viewers"], "departments": access["departments"]}
    rules = access["rules"]
    assigned_departments = set(default["departments"])
    for rule in rules.values():
        assigned_departments.update(rule["departments"])
    assigned_sources = {department.split("/", 1)[0] for department in assigned_departments}
    memberships = set()
    for source in sources:
        if source not in assigned_sources:
            continue
        rows = directory(source)
        if not isinstance(rows, list):
            continue
        for row in rows:
            if isinstance(row, dict) and str(row.get("email", "")).strip().lower() == user["email"]:
                memberships.update(department_keys(source, department_path(row)))

    def permitted(rule):
        return allowed(user, rule["viewers"]) or not memberships.isdisjoint(rule["departments"])

    default_access = permitted(default)
    if not rules:
        return (navigation, True) if default_access else ([], False)

    by_id = {item["id"]: item for item in navigation}
    inherited = {None: default_access}
    visible = set()
    has_library = False
    for item in navigation:
        identifier = item["id"]
        rule = rules.get(identifier)
        inherits_access = permitted(rule) if rule is not None else inherited[item["parent"]]
        inherited[identifier] = inherits_access
        if item["type"] != "library":
            continue
        has_library = True
        if not inherits_access:
            continue
        visible.add(identifier)
        parent = item["parent"]
        while parent is not None and parent not in visible:
            visible.add(parent)
            parent = by_id[parent]["parent"]

    can_view = bool(visible) or (not has_library and inherited[None])
    return [item for item in navigation if item["id"] in visible], can_view
