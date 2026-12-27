"""Erreurs métier traduites en réponses HTTP homogènes."""

from typing import Any


class OriaError(Exception):
    status = 400
    code = "erreur"

    def __init__(self, message: str, *, code: str | None = None, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.message = message
        self.code = code or type(self).code
        self.details = details or {}


class NotFound(OriaError):
    status, code = 404, "introuvable"


class Forbidden(OriaError):
    status, code = 403, "interdit"


class Unauthorized(OriaError):
    status, code = 401, "non_authentifie"


class Conflict(OriaError):
    status, code = 409, "conflit"


class RateLimited(OriaError):
    status, code = 429, "trop_de_requetes"


class BudgetBlocked(OriaError):
    status, code = 402, "budget_atteint"


class NoModelAvailable(OriaError):
    status, code = 503, "aucun_modele"


class PrivacyViolation(OriaError):
    status, code = 409, "confidentialite"
