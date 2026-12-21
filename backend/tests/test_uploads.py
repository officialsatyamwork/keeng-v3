"""Salon logo files stay on disk and keep a stable public URL."""

from pathlib import Path

from app.services.slugs import slugify_salon
from app.services.uploads import uploads_root


def test_uploads_root_is_not_a_temporary_fallback():
    root = uploads_root()
    assert root.is_dir()
    assert (root / "salons").is_dir()
    assert Path("/tmp/keeng-uploads") != root
    assert "keeng-uploads" not in str(root)


def test_manage_is_reserved_as_a_salon_subdomain():
    assert slugify_salon("Manage") == "manage-salon"
    assert slugify_salon("Kingsman") == "kingsman"
