"""Messages for AI Builder in the launcher interface language."""
from config_store import get_settings

LANGUAGES = {"uk": "Ukrainian", "en": "English", "de": "German"}
_MESSAGES = {
    "empty": ("Напиши повідомлення.", "Write a message.", "Schreibe eine Nachricht."),
    "wait": ("Дочекайся попередньої відповіді.", "Wait for the previous reply.", "Warte auf die vorherige Antwort."),
    "topic": ("Уточни, які моди або механіки ти хочеш у збірці.", "Which mods or mechanics do you want in the pack?", "Welche Mods oder Spielmechaniken soll das Paket enthalten?"),
    "none": ("Сумісних модів для цієї ідеї не знайдено. Уточни назви або зміни версію гри.", "No compatible mods found for that idea. Try specific mod names or a different game version.", "Keine passenden Mods gefunden. Versuche es mit konkreten Modnamen oder einer anderen Spielversion."),
    "missing": ("Не знайдено:", "Not found:", "Nicht gefunden:"),
    "no_theme": ("На основну тему сумісних модів не знайшов.", "I found no compatible mods for the main theme.", "Zum Hauptthema habe ich keine kompatiblen Mods gefunden."),
    "review": ("Переглянь список і обери, чи завантажувати збірку.", "Review the list and choose whether to download the pack.", "Prüfe die Liste und entscheide, ob du das Paket herunterladen möchtest."),
    "found": ("Підібрав {count} модів для Minecraft {version} ({loader}).", "Found {count} mods for Minecraft {version} ({loader}).", "{count} Mods für Minecraft {version} ({loader}) gefunden."),
    "hello": ("Привіт! Допоможу підібрати моди для збірки.", "Hi! I can help pick mods for a pack.", "Hallo! Ich helfe dir bei der Auswahl von Mods."),
    "thanks": ("Будь ласка! Можемо ще уточнити версію, завантажувач або тему збірки.", "You’re welcome! We can refine the game version, loader, or theme.", "Gerne! Wir können Spielversion, Loader oder Thema genauer festlegen."),
    "loaders": ("Fabric і Forge — різні завантажувачі. Обирай той, який підтримують потрібні моди.", "Fabric and Forge are separate loaders. Choose the one supported by the mods you want.", "Fabric und Forge sind verschiedene Loader. Wähle den Loader, den deine Mods unterstützen."),
    "fps": ("Для кращого FPS можна почати зі збірки з оптимізаційними модами під твою версію Minecraft.", "For better FPS, start with performance mods for your Minecraft version.", "Für bessere FPS kannst du mit Optimierungsmods für deine Minecraft-Version beginnen."),
    "context": ("Можеш уточнити попередній запит або підтвердити збірку після перегляду списку.", "You can refine your last request or confirm the pack after reviewing the list.", "Du kannst deine letzte Anfrage präzisieren oder das Paket nach Prüfung der Liste bestätigen."),
    "fallback": ("Опиши, яку збірку хочеш. Для вільнішої розмови можна підключити локальну модель Ollama.", "Describe the pack you want. For open-ended chat, connect a local Ollama model.", "Beschreibe dein gewünschtes Paket. Für freie Gespräche kannst du ein lokales Ollama-Modell verbinden."),
    "analyzing": ("Аналізую запит…", "Reading your request…", "Deine Anfrage wird geprüft…"),
    "settings_error": ("Перевір версію Minecraft і завантажувач.", "Check the Minecraft version and loader.", "Prüfe die Minecraft-Version und den Loader."),
    "checking": ("Перевіряю Modrinth: «{query}» ({index}/{total})…", "Checking Modrinth: {query} ({index}/{total})…", "Prüfe Modrinth: {query} ({index}/{total})…"),
    "performance": ("Оптимізація", "Performance", "Optimierung"),
    "theme": ("Тема: {query}", "Theme: {query}", "Thema: {query}"),
    "unavailable": ("Не вдалося перевірити моди на Modrinth. Спробуй ще раз.", "Could not check mods on Modrinth. Try again.", "Mods konnten auf Modrinth nicht geprüft werden. Versuche es erneut."),
    "choose_mods": ("Обери від 1 до 32 модів.", "Choose 1 to 32 mods.", "Wähle 1 bis 32 Mods."),
    "installing": ("Встановлюю {title} ({index}/{total})…", "Installing {title} ({index}/{total})…", "{title} wird installiert ({index}/{total})…"),
    "install_failed": ("Моди не вдалося встановити. Перевір з’єднання або зміни версію гри.", "Mods could not be installed. Check your connection or change the game version.", "Mods konnten nicht installiert werden. Prüfe die Verbindung oder ändere die Spielversion."),
    "installed": ("Збірку «{name}» створено.", "Created the pack “{name}”.", "Das Paket „{name}“ wurde erstellt."),
    "ready": ("Збірка готова!", "The pack is ready!", "Das Paket ist fertig!"),
}


def language():
    value = get_settings().get("language")
    return value if value in LANGUAGES else "en"


def text(locale, key, **params):
    index = {"uk": 0, "en": 1, "de": 2}.get(locale, 1)
    return _MESSAGES[key][index].format(**params)
