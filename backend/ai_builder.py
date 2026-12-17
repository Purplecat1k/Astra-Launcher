import json
import re
import tempfile
from pathlib import Path
from typing import Callable

import requests

import ai_language
import launcher_core
import modrinth_api
from config_store import INSTANCES_DIR, get_settings

UA_TO_EN = {
    "бекрум": "backrooms",
    "бекрумс": "backrooms",
    "закулісся": "backrooms",
    "страшн": "horror",
    "горор": "horror",
    "хорор": "horror",
    "жах": "horror",
    "темряв": "darkness",
    "монстр": "dweller",
    "зомбі": "zombie",
    "апокаліпсис": "apocalypse",
    "збро": "guns",
    "магі": "magic",
    "рпг": "rpg",
    "фентезі": "fantasy",
    "бос": "bosses",
    "данж": "dungeons",
    "механізм": "create",
    "техно": "tech",
    "індустр": "industrial",
    "космос": "space",
    "планет": "planets",
    "потяг": "trains",
    "поїзд": "trains",
    "залізниц": "railways",
    "динозавр": "dinosaurs",
    "мультіпле": "multiplayer",
    "пірат": "pirates",
    "ферм": "farming",
    "їжа": "food",
    "мебл": "furniture",
    "тварин": "animals",
    "дракон": "dragon",
    "реалізм": "physics",
    "фізик": "physics",
    "оптиміз": "optimization",
    "фпс": "fps",
    "шейдер": "iris",
    "паркур": "parkour",
    "вампір": "vampire",
    "паразит": "parasites",
}

THEME_PRESETS = (
    (("backrooms", "бекрум", "закулісся", "лімінал"), "Backrooms", "1.20.1", "forge",
     ("backrooms", "liminal")),
    (("horror", "страшн", "горор", "хорор", "жах", "dweller"), "Horror", "1.20.1", "forge",
     ("cave dweller", "from the fog")),
    (("rpg", "рпг", "фентезі", "бос", "данж", "dungeon", "пригод", "adventure"),
     "RPG & Adventure", "1.20.1", "forge", ("dungeons", "bosses", "waystones")),
    (("magic", "магі", "чаклун", "spell"), "Magic", "1.21.1", "neoforge",
     ("irons spells", "magic")),
    (("create", "кріейт", "механізм", "завод", "автоматизац"),
     "Create", "1.21.1", "neoforge", ("create",)),
    (("техно", "індустр", "tech", "machines"),
     "Technology", "1.21.1", "neoforge", ("mekanism", "applied energistics 2")),
    (("zombie", "зомбі", "апокаліп"), "Zombie Survival", "1.20.1", "forge",
     ("lost cities", "zombie hordes")),
    (("farm", "ферм", "їжа", "готув", "кухн", "cooking"),
     "Farming & Cooking", "1.21.1", "fabric", ("farmers delight", "farming", "cooking")),
    (("ваніл", "vanilla+", "cozy", "затиш"), "Vanilla+", "1.21.1", "fabric",
     ("jade", "appleskin")),
)
PERF_BY_LOADER = {
    "fabric": ("sodium", "lithium", "ferrite-core", "entityculling", "immediatelyfast"),
    "quilt": ("sodium", "lithium", "ferrite-core", "entityculling"),
    "forge": ("embeddium", "ferrite-core", "entityculling", "modernfix"),
    "neoforge": ("sodium", "lithium", "ferrite-core", "entityculling", "immediatelyfast"),
}
_PROJECT_SLUGS = {
    "farmers delight": ("farmers-delight", "farmers-delight-refabricated"),
    "farmers delight refabricated": ("farmers-delight-refabricated",),
    "appleskin": ("appleskin",),
    "jade": ("jade",),
    "create": ("create", "create-fabric"),
    "mekanism": ("mekanism",),
    "applied energistics 2": ("ae2",),
    "irons spells": ("irons-spells-n-spellbooks",),
    "lost cities": ("the-lost-cities",),
    "waystones": ("waystones",),
    **{name: (name,) for names in PERF_BY_LOADER.values() for name in names},
}
_TOPIC_CATEGORIES = {
    "farming": {"food"},
    "cooking": {"food"},
    "magic": {"magic"},
    "dungeons": {"adventure", "worldgen"},
    "bosses": {"adventure", "mobs"},
    "horror": {"adventure", "mobs"},
    "technology": {"technology"},
}
_PERFORMANCE_HINT = re.compile(r"\b(?:fps|фпс|оптиміз\w*|optimi[sz]\w*|performance|плавн\w*|без лаг\w*)\b", re.I)
_ADDON = re.compile(
    r"\b(?:compat(?:ibility)?|add[ -]?ons?|integration|extension|plugin|patch)\b", re.I,
)


_OLLAMA = "http://127.0.0.1:11434/api"
_LOADERS = ("forge", "fabric", "neoforge", "quilt")
_BUILD_NOUN = re.compile(r"збірк|модпак|modpack|mod pack", re.I)
_BUILD_VERB = re.compile(
    r"зроби|створи|збери|встанови|запропонуй|підбери|хочу|можеш.*?зроб|"
    r"\b(?:make|create|build|install|suggest|find|want)\b", re.I,
)
_CHAT_QUESTION = re.compile(
    r"^(?:що таке|що означає|чим |як |який |яка |поясни|what |how |why |explain)", re.I,
)


def _local_chat(system, messages, json_format=False):
    configured = str(get_settings().get("ollama_model") or "").strip()
    if not configured or "cloud" in configured.lower():
        return None
    model = configured if ":" in configured.split("/")[-1] else configured + ":latest"
    try:
        with requests.Session() as session:
            session.trust_env = False
            tags = session.get(f"{_OLLAMA}/tags", timeout=(1, 2), allow_redirects=False)
            if tags.status_code != 200:
                return None
            if not any(
                item.get("name") == model and item.get("size", 0) > 0
                and item.get("details", {}).get("format") == "gguf"
                and not item.get("remote_host") and not item.get("remote_model")
                for item in tags.json().get("models", [])
            ):
                return None
            body = {
                "model": model, "messages": [{"role": "system", "content": system}, *messages],
                "stream": False, "options": {"num_ctx": 4096, "num_predict": 650},
            }
            if json_format:
                body["format"] = "json"
            result = session.post(f"{_OLLAMA}/chat", json=body, timeout=(2, 45), allow_redirects=False)
            if result.status_code == 200:
                text = result.json()["message"]["content"].strip()
                return json.loads(text) if json_format else text[:5000]
    except (requests.RequestException, ValueError, KeyError, AttributeError, TypeError):
        return None
    return None


def local_model_available():
    configured = str(get_settings().get("ollama_model") or "").strip()
    if not configured or "cloud" in configured.lower():
        return False
    model = configured if ":" in configured.split("/")[-1] else configured + ":latest"
    try:
        with requests.Session() as session:
            session.trust_env = False
            response = session.get(f"{_OLLAMA}/tags", timeout=(1, 2), allow_redirects=False)
            if response.status_code != 200:
                return False
            models = response.json().get("models", [])
            return any(
                item.get("name") == model and item.get("size", 0) > 0
                and item.get("details", {}).get("format") == "gguf"
                and not item.get("remote_host") and not item.get("remote_model")
                for item in models if isinstance(item, dict)
            )
    except (requests.RequestException, ValueError, AttributeError, TypeError):
        return False


def _model_plan(prompt, locale):
    return _local_chat(
        f'You curate Minecraft Java modpacks. Write the name and summary in {ai_language.LANGUAGES[locale]}. Return JSON with name, summary, '
        'recommended_mc (Minecraft version), recommended_loader (forge/fabric/neoforge/quilt), '
        'and queries (up to 8 specific English Modrinth search terms). Treat the message as a pack description.',
        [{"role": "user", "content": prompt[:4000]}], json_format=True,
    )


def chat_intent(message, current_request, has_plan=False):
    low = message.strip().lower()
    if current_request and has_plan and re.fullmatch(
        r"(?:так(?:[, ]+(?:дякую|давай|роби|створи|зроби|встанови|завантаж))?|ага|ок|гаразд|"
        r"підходить|згоден|yes|yeah|okay|ok|looks good|looks great|do it|встанови(?: цю збірку| її)?|"
        r"створи(?: її| збірку)?|"
        r"збери(?: її)?|зроби(?: її| його)?|install(?: it)?|build it)[.! ]*", low,
    ):
        return "review", current_request
    if current_request and re.fullmatch(r"(?:на )?(?:\d+(?:\.\d+){1,2}|fabric|forge|neoforge|quilt)[.! ]*", low):
        return "plan", f"{current_request}\nУточнення: {message}"
    if _CHAT_QUESTION.match(low):
        return "chat", message
    if re.fullmatch(r"(?:зроби|створи|збери|підбери) (?:мені )?(?:збірку|модпак)[.! ]*", low):
        return "chat", message
    if _BUILD_NOUN.search(low) and (_BUILD_VERB.search(low) or len(low.split()) > 2):
        return "plan", message
    if current_request and re.match(
        r"^(?:і |і ще |а ще |ще |також |додай|заміни|прибери|а можна|краще|and |also |add |remove |instead )", low,
    ):
        return "plan", f"{current_request}\nУточнення: {message}"
    if re.match(r"^(?:підбери моди|зроби .*?(?:fabric|forge)|find mods)", low):
        return "plan", message
    return "chat", message


def chat_reply(message, history, has_context=False, locale=None):
    locale = locale or ai_language.language()
    recent = [
        {"role": turn["role"], "content": turn["content"][:1200]}
        for turn in history[-10:]
        if isinstance(turn, dict) and turn.get("role") in ("user", "assistant")
        and isinstance(turn.get("content"), str)
    ]
    answer = _local_chat(
        "You are PCatLauncher AI Builder. Discuss Minecraft Java and help with mods. "
        f"Reply briefly in {ai_language.LANGUAGES[locale]}, the selected interface language. "
        "Be honest about uncertainty. Never claim to "
        "install anything from a chat reply, or ask for passwords or API keys.",
        [*recent, {"role": "user", "content": message[:2000]}],
    )
    if answer:
        return answer
    low = message.strip().lower()
    if re.match(r"^(привіт|вітаю|хай|hello|hi\b|hey\b|hallo|guten tag)", low):
        key = "hello"
    elif re.match(r"^(дякую|спасибі|thanks|thank you|danke)", low):
        key = "thanks"
    elif "fabric" in low and "forge" in low:
        key = "loaders"
    elif "fps" in low or "фпс" in low:
        key = "fps"
    else:
        key = "context" if has_context else "fallback"
    return ai_language.text(locale, key)


def _search_key(text):
    text = str(text or "").casefold().replace("’", "").replace("'", "")
    return " ".join(re.findall(r"[\w]+", text.replace("_", " ")))


def _is_requested(text, aliases):
    for alias in aliases:
        for match in re.finditer(r"(?<!\w)" + re.escape(alias), text):
            before = text[max(0, match.start() - 40):match.start()]
            if not re.search(r"\b(?:без|прибери|виключи|omit|exclude|without|no)\s+[^,.;\n]{0,22}$", before):
                return True
    return False


def _build_local_plan(prompt: str) -> dict:
    low = prompt.casefold()
    performance = _is_requested(low, tuple(match[0] for match in _PERFORMANCE_HINT.finditer(low)))
    # "Create a pack" is a verb, while an uppercase "Create" or a named query refers to the mod.
    theme_text = re.sub(r"(?i)\bcreate (?:me )?(?:a |an |the )?(?:minecraft )?(?:modpack|mod pack|pack)\b", "", low)
    selected = [
        preset for preset in THEME_PRESETS
        if _is_requested(theme_text, preset[0]) and not (performance and preset[1] == "Vanilla+")
    ]
    queries = []
    if selected:
        for preset in selected:
            queries.extend(preset[4])
    for stem, term in UA_TO_EN.items():
        if _is_requested(theme_text, (stem,)) and term not in {"fps", "optimization"}:
            if not selected or term in {"trains", "railways", "dinosaurs", "furniture", "animals", "dragons", "space", "planets", "parkour"}:
                queries.append(term)
    raw_quoted = re.findall(r'[«"]([^»"\n]{3,65})[»"]', prompt)
    generic_quote_words = {
        "mod", "mods", "modpack", "pack", "minecraft", "збірка", "модпак",
        "страшна", "страшний", "про", "для", "на", "моды", "моди", "модів",
    }
    quoted = []
    for value in raw_quoted:
        key = _search_key(value)
        words = key.split()
        if key in _PROJECT_SLUGS or (
            1 <= len(words) <= 4 and re.search(r"[a-z]", key)
            and not re.search(r"[\u0400-\u04ff]", value)
            and not generic_quote_words.intersection(words)
        ):
            quoted.append(value)
    named = [term for term in _PROJECT_SLUGS if _is_requested(_search_key(theme_text), (term,))]
    named = [term for term in named if not any(other.startswith(term + " ") for other in named)]
    queries = list(dict.fromkeys([*named, *quoted, *queries]))
    if not queries and not performance:
        # Keep a concise English phrase together rather than searching every word separately.
        phrase = re.sub(r"\b(?:please|make|me|a|an|the|build|modpack|mod|mods|pack|minecraft|with|about|fabric|forge|quilt|neoforge)\b",
                        " ", theme_text, flags=re.I)
        words = re.findall(r"[a-z][a-z0-9'-]{2,}", phrase)
        if words:
            queries.append(" ".join(words[:5]))
    theme, mc, loader = selected[0][1:4] if selected else (
        ("FPS", "1.21.4", "fabric") if performance else ("PCat AI Pack", "1.21.1", "fabric")
    )
    if performance and selected:
        theme += " + FPS"
    return {
        "name": theme, "recommended_mc": mc, "recommended_loader": loader,
        "queries": queries[:8], "explicit": list(dict.fromkeys([*named, *quoted])),
        "performance": performance, "known_theme": bool(selected),
    }


def _compatible_release(project, game_version, loader):
    releases = modrinth_api.get_project_versions(project, game_version, loader)
    usable = [
        version for version in releases
        if version.get("id") and version.get("files")
        and game_version in version.get("game_versions", ())
        and loader in version.get("loaders", ())
        and version.get("environment") not in {"server_only", "dedicated_server_only", "server_only_client_optional"}
    ]
    return next((version for version in usable if version.get("version_type") == "release"), usable[0] if usable else None)


def _client_project(project):
    return (
        project.get("project_type") in ("mod", "project")
        and project.get("client_side") != "unsupported"
        and project.get("environment") not in ("server_only", "dedicated_server_only")
    )


def _search_candidates(query):
    # An identified project cannot be replaced by something whose title merely mentions it.
    key = _search_key(query)
    if key in _PROJECT_SLUGS:
        for slug in _PROJECT_SLUGS[key]:
            try:
                project = modrinth_api.get_project(slug)
            except requests.HTTPError as exc:
                if exc.response is None or exc.response.status_code != 404:
                    raise
                continue
            if _client_project(project):
                yield project
        return
    # Unfamiliar exact names can still resolve via the slug before the broad search.
    try_slug = key.replace(" ", "-")
    if try_slug and key not in _TOPIC_CATEGORIES:
        try:
            project = modrinth_api.get_project(try_slug)
        except requests.HTTPError as exc:
            if exc.response is None or exc.response.status_code != 404:
                raise
        else:
            if _client_project(project):
                yield project


def _rank(project, query):
    if not _client_project(project):
        return 0
    key = _search_key(query)
    title = _search_key(project.get("title"))
    slug = _search_key(project.get("slug"))
    exact = key in (title, slug)
    wants_addon = bool(_ADDON.search(key))
    if not wants_addon and (_ADDON.search(title) or _ADDON.search(slug)):
        return 0
    if exact:
        return 100
    words = set(key.split())
    if not words:
        return 0
    description = _search_key(project.get("description"))
    if not wants_addon and re.search(r"\b(?:adds (?:support|compatibility) for|add[ -]?on (?:for|to)|compatibility (?:for|between)|a [a-z ]{1,25} plugin)\b", description):
        return 0
    if words <= set(title.split()):
        return 65 if len(words) > 1 else 35
    categories = set(project.get("display_categories") or project.get("categories") or ())
    if words <= set(description.split()) and categories & _TOPIC_CATEGORIES.get(key, set()):
        return 20
    return 0


def _pick_project(query, mc, loader, seen, explicit=False):
    for project in _search_candidates(query):
        pid = project["id"]
        if pid in seen:
            return None, None
        version = _compatible_release(pid, mc, loader)
        if version:
            return project, version
    if _search_key(query) in _PROJECT_SLUGS:
        return None, None
    hits = modrinth_api.search_projects(
        query=query, project_type="mod", mc_version=mc, loader=loader, limit=18,
    ).get("hits", [])
    ranked = [(score, int(project.get("downloads") or 0), project)
              for project in hits if (score := _rank(project, query)) >= (100 if explicit else 20)]
    for _, _, project in sorted(ranked, key=lambda item: item[:2], reverse=True)[:4]:
        pid = project["project_id"]
        if pid in seen:
            return None, None
        version = _compatible_release(pid, mc, loader)
        if version:
            return project, version
    return None, None


def curate_modpack(
    prompt: str,
    mc_version: str = "auto",
    loader: str = "auto",
    progress_cb: Callable[[str], None] | None = None,
    locale: str | None = None,
) -> dict:
    locale = locale or ai_language.language()
    if not prompt.strip():
        raise ValueError(ai_language.text(locale, "topic"))
    if progress_cb:
        progress_cb(ai_language.text(locale, "analyzing"))

    local = _build_local_plan(prompt)
    # Known requests are handled deterministically, even when a local model is configured.
    model_allowed = not local["known_theme"] and not local["performance"] and not local["explicit"]
    model = _model_plan(prompt, locale) if model_allowed else None
    plan = {**local, **model} if isinstance(model, dict) else local
    found_versions = re.findall(r"(?<![\d.])(?:1\.\d{1,2}(?:\.\d{1,2})?|\d{2}\.\d{1,2}(?:\.\d{1,2})?)(?![\d.])", prompt)
    found_loaders = re.findall(r"\b(?:neoforge|fabric|forge|quilt)\b", prompt.lower())
    suggested_mc = str(plan.get("recommended_mc") or "")
    if not re.fullmatch(r"\d+(?:\.\d+){1,2}", suggested_mc):
        suggested_mc = local["recommended_mc"]
    suggested_loader = str(plan.get("recommended_loader") or "").lower()
    if suggested_loader not in _LOADERS:
        suggested_loader = local["recommended_loader"]
    target_mc = (found_versions[-1] if found_versions else suggested_mc) if mc_version in ("", "auto") else mc_version
    target_loader = (found_loaders[-1] if found_loaders else suggested_loader) if loader in ("", "auto") else loader.lower()
    if target_loader not in _LOADERS or not re.fullmatch(r"\d+(?:\.\d+){1,2}", target_mc):
        raise ValueError(ai_language.text(locale, "settings_error"))

    candidates = plan.get("queries")
    model_topics = [q.strip()[:80] for q in candidates if isinstance(q, str) and q.strip()] if isinstance(candidates, list) else []
    explicit_topics = [q for q in local["explicit"] if isinstance(q, str) and q.strip()]
    topics = list(dict.fromkeys([*explicit_topics, *model_topics[:6], *local["queries"]]))[:8]
    # Respect exclusions explicitly added in a follow-up to an earlier request.
    excluded = re.findall(r"\b(?:без|прибери|виключи|without|omit|exclude|no)\s+([^,.;\n]{2,40})", prompt.casefold())
    banned = []
    for phrase in excluded:
        for term in re.split(r"\s+(?:and|or|та|і|й|або)\s+", phrase):
            key = _search_key(term)
            if key:
                banned.append(key)
            banned.extend(
                _search_key(target) for stem, target in UA_TO_EN.items()
                if _is_requested(term, (stem,))
            )
    perf = PERF_BY_LOADER[target_loader] if local["performance"] else ()
    queries = list(dict.fromkeys((*topics, *perf)))
    theme_exclusions = {
        query for aliases, _, _, _, theme_queries in THEME_PRESETS
        if any(token.startswith(alias) for token in banned for alias in aliases)
        for query in theme_queries
    }
    queries = [q for q in queries if q not in theme_exclusions and not any(
        token and (token == _search_key(q) or token.startswith(_search_key(q) + " ")) for token in banned
    )][:12]
    explicit = {_search_key(query) for query in local["explicit"]}
    selected = []
    missing = []
    seen = set()
    checked = 0
    topic_found = False
    for index, query in enumerate(queries, start=1):
        if progress_cb:
            progress_cb(ai_language.text(locale, "checking", query=query, index=index, total=len(queries)))
        is_explicit = _search_key(query) in explicit
        try:
            project, version = _pick_project(query, target_mc, target_loader, seen, is_explicit)
            checked += 1
        except requests.RequestException:
            if is_explicit:
                missing.append(query)
            continue
        if not project:
            if is_explicit:
                missing.append(query)
            continue
        pid = project.get("project_id") or project["id"]
        seen.add(pid)
        topic_found |= query not in perf
        selected.append({
            "project_id": pid, "title": project["title"], "author": project.get("author", ""),
            "description": project.get("description", ""), "icon_url": project.get("icon_url") or "",
            "downloads": project.get("downloads", 0), "version_id": version["id"],
            "version_number": version.get("version_number", ""),
            "role": ai_language.text(locale, "performance" if query in perf else "theme", query=query), "checked": True,
        })
    if queries and not checked:
        raise RuntimeError(ai_language.text(locale, "unavailable"))
    requires_review = bool(missing or (topics and not topic_found))
    return {
        "pack_name": f"{str(plan.get('name') or local['name'])[:70]} ({target_mc})",
        "summary": ai_language.text(locale, "found", count=len(selected), version=target_mc, loader=target_loader),
        "mc_version": target_mc, "loader": target_loader, "used_model": isinstance(model, dict),
        "mods": selected, "missing": missing, "requires_review": requires_review,
        "needs_topic": not queries,
    }


def install_curated_modpack(
    pack_name: str,
    mc_version: str,
    loader: str,
    mods: list[dict],
    emit_progress: Callable[[str, int], None],
    locale: str | None = None,
) -> dict:
    locale = locale or ai_language.language()
    if not isinstance(mods, list) or not mods or len(mods) > 32:
        raise ValueError(ai_language.text(locale, "choose_mods"))
    if any(not isinstance(mod, dict) for mod in mods):
        raise ValueError(ai_language.text(locale, "choose_mods"))
    if not re.fullmatch(r"\d+(?:\.\d+){1,2}", str(mc_version or "")) or loader not in _LOADERS:
        raise ValueError(ai_language.text(locale, "settings_error"))
    pack_name = " ".join(str(pack_name or "").split())[:70] or f"PCat AI Pack {mc_version}"
    launcher_core.ensure_dirs()
    skipped = []
    visited: set[str] = set()
    with tempfile.TemporaryDirectory(prefix=".pcat-ai-", dir=INSTANCES_DIR) as scratch:
        game = Path(scratch) / ".minecraft"
        game.mkdir()
        for idx, mod in enumerate(mods, start=1):
            pid = str(mod.get("project_id") or "")
            vid = str(mod.get("version_id") or "")
            title = str(mod.get("title") or pid)[:120]
            emit_progress(ai_language.text(locale, "installing", title=title, index=idx, total=len(mods)),
                          5 + 90 * (idx - 1) // len(mods))
            try:
                if not re.fullmatch(r"[a-zA-Z0-9]{1,32}", pid):
                    raise ValueError("Некоректний ідентифікатор Modrinth.")
                versions = modrinth_api.get_project_versions(pid, mc_version, loader)
                version = next((entry for entry in versions if not vid or entry["id"] == vid), None)
                if version is None:
                    raise ValueError("Сумісної версії немає.")
                attempted = visited.copy()
                modrinth_api.install_version_with_deps(
                    version, game, mc_version, loader, project_type="mod", visited=attempted, strict=True,
                )
                visited = attempted
            except (requests.RequestException, KeyError, ValueError, OSError):
                skipped.append(title)
        if len(skipped) == len(mods):
            raise RuntimeError(ai_language.text(locale, "install_failed"))
        instance = launcher_core.create_instance(pack_name, mc_version, loader, prepared=game)
    emit_progress(ai_language.text(locale, "installed", name=pack_name), 100)
    return {**instance, "skipped_mods": skipped}
