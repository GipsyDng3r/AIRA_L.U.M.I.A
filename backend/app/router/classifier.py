"""Classification déterministe des demandes : gratuite, instantanée et sans envoi de données."""

import re
from dataclasses import dataclass, field
from enum import StrEnum


class Task(StrEnum):
    CHAT = "conversation"
    TRANSLATION = "traduction"
    SUMMARY = "resume"
    WRITING = "redaction"
    CODING = "programmation"
    DEBUGGING = "debogage"
    CODE_REVIEW = "analyse_code"
    ARCHITECTURE = "architecture"
    REASONING = "raisonnement"
    DOCUMENTS = "analyse_documentaire"
    WEB_SEARCH = "recherche_web"
    VISION = "vision"
    STRUCTURED = "generation_structuree"
    AGENTIC = "agentique"


LABELS = {
    Task.CHAT: "conversation simple", Task.TRANSLATION: "traduction", Task.SUMMARY: "résumé",
    Task.WRITING: "rédaction", Task.CODING: "programmation", Task.DEBUGGING: "débogage",
    Task.CODE_REVIEW: "analyse de code", Task.ARCHITECTURE: "architecture logicielle",
    Task.REASONING: "raisonnement complexe", Task.DOCUMENTS: "analyse documentaire",
    Task.WEB_SEARCH: "recherche Web", Task.VISION: "analyse d'image",
    Task.STRUCTURED: "génération structurée", Task.AGENTIC: "tâche agentique",
}  # fmt: skip

# Complexité de départ par catégorie, entre 0 et 1.
BASE = {
    Task.CHAT: 0.1, Task.TRANSLATION: 0.2, Task.SUMMARY: 0.25, Task.WRITING: 0.35, Task.CODING: 0.55,
    Task.DEBUGGING: 0.6, Task.CODE_REVIEW: 0.6, Task.ARCHITECTURE: 0.75, Task.REASONING: 0.75,
    Task.DOCUMENTS: 0.4, Task.WEB_SEARCH: 0.35, Task.VISION: 0.4, Task.STRUCTURED: 0.3, Task.AGENTIC: 0.65,
}  # fmt: skip

CODE_TASKS = {Task.CODING, Task.DEBUGGING, Task.CODE_REVIEW, Task.ARCHITECTURE}

_RULES: list[tuple[Task, float, str]] = [
    (Task.TRANSLATION, 3, r"\b(tradui[srt]\w*|traduction|translate|en (anglais|espagnol|allemand|italien))\b"),
    (Task.SUMMARY, 3, r"\b(résum\w+|resum\w+|synthéti\w+|synthès\w+|summar\w+|tl;?dr|points clés)\b"),
    (Task.DEBUGGING, 3.5, r"(traceback|stack ?trace|\bexception\b|\bdébog\w+|\bdebug\w*|\bbug\w*|"
                          r"ne (marche|fonctionne) (pas|plus)|segfault|\w+Error:)"),
    (Task.CODE_REVIEW, 3.2, r"\b(revue de code|code review|analyse\w* (ce|le|mon) code|relis (ce|mon) code|"
                            r"refactor\w*)\b"),
    (Task.ARCHITECTURE, 3.4, r"\b(architectures?|microservices?|conception logicielle|system design|"
                             r"schéma de base de données|scalab\w+)\b"),
    (Task.CODING, 3, r"\b(code[rsz]?|fonction (python|js|javascript|typescript|sql)|implément\w+|script|"
                     r"programme[rs]?|classe python|regex|requête sql|algorithme|composant react|dockerfile)\b"),
    (Task.REASONING, 3, r"\b(démontr\w+|prouve\w*|raisonne\w*|étape par étape|step by step|théorème|équation|"
                        r"résou[sd]\w*|probabilité|logique|optimis\w+|stratégie|dilemme)\b"),
    (Task.WEB_SEARCH, 3, r"\b(cherche\w* (sur|dans) (le web|internet)|recherche web|actualités?|"
                         r"dernières? (nouvelles|version)|aujourd'hui|cours (actuel|de l'action)|météo|en 20\d\d)\b"),
    (Task.STRUCTURED, 3, r"\b(json|csv|yaml|xml|tableau (de données|structuré)|au format structuré)\b"),
    (Task.WRITING, 2.5, r"\b(rédige\w*|écri[st]\w*|article|lettre|e-?mail|courriel|discours|poème|histoire|"
                        r"reformule\w*|corrige\w* (ce|mon|le) texte)\b"),
    (Task.AGENTIC, 3, r"\b(mission|automatise\w*|plan d'action|puis (exécute|envoie|crée)|plusieurs étapes)\b"),
]  # fmt: skip
RULES = [(t, w, re.compile(p, re.I)) for t, w, p in _RULES]
HARD = re.compile(
    r"\b(complexe|approfondi\w*|détaillé\w*|rigoureu\w+|exhausti\w+|expert|compar\w+|justifi\w+|"
    r"compromis|trade-?offs?|cas limites|concurren\w+|distribué\w*|sécurité|preuve)\b",
    re.I,
)
CODE_BLOCK = re.compile(r"```|^\s*(def |class |import |function |const |#include|SELECT )", re.M)


@dataclass(slots=True)
class Analysis:
    task: Task
    complexity: float
    input_tokens: int
    expected_output_tokens: int
    needs_vision: bool = False
    needs_tools: bool = False
    needs_reasoning: bool = False
    needs_search: bool = False
    demanding: bool = False  # vocabulaire qui annonce une réponse fouillée
    needs_code: bool = False
    needs_json: bool = False
    signals: list[str] = field(default_factory=list)


def estimate_tokens(text: str) -> int:
    """Approximation prudente pour du français et du code : 3,3 caractères par token."""
    return int(len(text) / 3.3) + 1 if text else 0


def classify(
    prompt: str,
    *,
    context_tokens: int = 0,
    image_count: int = 0,
    document_count: int = 0,
    agentic: bool = False,
) -> Analysis:
    scores: dict[Task, float] = dict.fromkeys(Task, 0.0)
    scores[Task.CHAT] = 1.0
    signals: list[str] = []
    for task, weight, pattern in RULES:
        if n := len(pattern.findall(prompt)):
            scores[task] += weight + min(n - 1, 3) * 0.4
    has_code = bool(CODE_BLOCK.search(prompt))
    if has_code:
        signals.append("code présent")
        scores[Task.CODING] += 1
        scores[Task.DEBUGGING] += 0.5 if scores[Task.DEBUGGING] else 0
        scores[Task.CODE_REVIEW] += 1.2
    if document_count:
        signals.append(f"{document_count} document(s)")
        scores[Task.DOCUMENTS] += 2.8
    if image_count:
        signals.append(f"{image_count} image(s)")
        scores[Task.VISION] += 5
    if agentic:
        scores[Task.AGENTIC] += 6
    task = max(scores, key=lambda t: scores[t])

    own_tokens = estimate_tokens(prompt)
    complexity = BASE[task]
    hard = len(HARD.findall(prompt))
    if hard:
        signals.append("vocabulaire exigeant")
        complexity += min(0.2, 0.07 * hard)
    if own_tokens > 400:
        signals.append("demande longue")
        complexity += min(0.15, own_tokens / 20000)
    if prompt.count("?") >= 3 or len(re.findall(r"^\s*(\d+[.)]|-)\s", prompt, re.M)) >= 4:
        signals.append("plusieurs questions ou contraintes")
        complexity += 0.1
    complexity = round(min(1.0, complexity), 2)
    if context_tokens > 20000:
        signals.append("contexte volumineux")

    expected = {Task.CHAT: 350, Task.TRANSLATION: own_tokens + 100, Task.SUMMARY: 600}.get(
        task, 1500 if task in CODE_TASKS | {Task.REASONING, Task.WRITING, Task.AGENTIC} else 900
    )
    return Analysis(
        task=task,
        complexity=complexity,
        input_tokens=own_tokens + context_tokens + image_count * 1200,
        expected_output_tokens=expected,
        needs_vision=image_count > 0,
        needs_tools=agentic,
        needs_reasoning=complexity >= 0.7,
        demanding=hard > 0,
        needs_search=scores[Task.WEB_SEARCH] > 0,
        needs_code=task in CODE_TASKS,
        needs_json=task == Task.STRUCTURED and bool(re.search(r"\bjson\b", prompt, re.I)),
        signals=signals,
    )
