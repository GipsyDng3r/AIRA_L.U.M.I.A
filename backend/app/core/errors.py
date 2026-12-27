"""Erreurs métier traduites en réponses HTTP homogènes."""

from typing import Any


class NexusError(Exception):
    status = 400
    code = "erreur"

    def __init__(self, message: str, *, code: str | None = None, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.message = message
        self.code = code or type(self).code
        self.details = details or {}


class NotFound(NexusError):
    status, code = 404, "introuvable"


class Forbidden(NexusError):
    status, code = 403, "interdit"


class Unauthorized(NexusError):
    status, code = 401, "non_authentifie"


class Conflict(NexusError):
    status, code = 409, "conflit"


class RateLimited(NexusError):
    status, code = 429, "trop_de_requetes"


class BudgetBlocked(NexusError):
    status, code = 402, "budget_atteint"


class NoModelAvailable(NexusError):
    status, code = 503, "aucun_modele"


class PrivacyViolation(NexusError):
    status, code = 409, "confidentialite"
