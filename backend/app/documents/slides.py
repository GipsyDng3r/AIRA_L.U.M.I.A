"""PowerPoint sans Pillow, que python-pptx importe pour des fonctions dont Aira ne se sert pas : mesurer une image ajoutée
et ajuster une police. Pillow n'est donc pas installé (voir pyproject.toml), et ses failles ne concernent pas le serveur.
"""

import sys
from types import ModuleType

_names = ("PIL", "PIL.Image", "PIL.ImageFont")
_absent = [n for n in _names if n not in sys.modules]
try:
    for name in _absent:
        sys.modules[name] = ModuleType(name)
    pil = sys.modules["PIL"]
    for child in ("Image", "ImageFont"):
        if not hasattr(pil, child):
            setattr(pil, child, sys.modules[f"PIL.{child}"])
    from pptx import Presentation
finally:
    # Les autres bibliothèques (fpdf2, pypdf, openpyxl) savent s'en passer : elles doivent le voir absent.
    for name in _absent:
        sys.modules.pop(name, None)

__all__ = ["Presentation"]
