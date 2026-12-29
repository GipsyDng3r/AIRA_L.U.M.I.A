"""Erreurs métier traduites en réponses HTTP homogènes."""

from typing import Any


class AiraError(Exception):
    status = 400
    code = "erreur"

    def __init__(self, message: str, *, code: str | None = None, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.message = message
        self.code = code or type(self).code
        self.details = details or {}


class NotFound(AiraError):
    status, code = 404, "introuvable"


class Forbidden(AiraError):
    status, code = 403, "interdit"


class Unauthorized(AiraError):
    status, code = 401, "non_authentifie"


class Conflict(AiraError):
    status, code = 409, "conflit"


class RateLimited(AiraError):
    status, code = 429, "trop_de_requetes"


class BudgetBlocked(AiraError):
    status, code = 402, "budget_atteint"


class NoModelAvailable(AiraError):
    status, code = 503, "aucun_modele"


class PrivacyViolation(AiraError):
    status, code = 409, "confidentialite"
