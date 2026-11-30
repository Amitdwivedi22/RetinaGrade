from types import MappingProxyType

CLASS_NAMES = ("No DR", "Mild DR", "Moderate DR", "Severe DR", "Proliferative DR")
CLASS_MAPPING = MappingProxyType(dict(enumerate(CLASS_NAMES)))
