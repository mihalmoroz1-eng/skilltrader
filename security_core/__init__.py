"""SkillTrade Security Core: read-only static security checks."""

from .scanner import Finding, scan

__all__ = ["Finding", "scan"]
