import tempfile
from unittest.mock import Mock, patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings

from .storage import EvidenceStorage


def http_response(body, status=200):
    response = Mock()
    response.status = status
    response.read.return_value = body
    response.__enter__ = Mock(return_value=response)
    response.__exit__ = Mock(return_value=False)
    return response


class EvidenceStorageTests(SimpleTestCase):
    @override_settings(
        SUPABASE_STORAGE_ENABLED=True,
        SUPABASE_URL="https://project.supabase.co",
        SUPABASE_SECRET_KEY="server-secret",
        SUPABASE_BUCKET="evidencias",
    )
    @patch("common.storage.get_random_string", return_value="12345678")
    @patch("common.storage.urlopen")
    def test_saves_to_private_supabase_bucket_and_returns_signed_url(self, urlopen, _random_string):
        urlopen.side_effect = [
            http_response(b'{"Key":"evidence/news/17/photo.jpg"}'),
            http_response(b'{"signedURL":"/object/sign/evidencias/evidence/news/17/photo_12345678.jpg?token=abc"}'),
        ]
        storage = EvidenceStorage()
        saved_name = storage.save(
            "evidence/news/17/photo.jpg",
            SimpleUploadedFile("photo.jpg", b"photo-bytes", content_type="image/jpeg"),
        )

        self.assertTrue(saved_name.startswith("evidence/news/17/photo_"))
        self.assertEqual(
            storage.url(saved_name),
            f"https://project.supabase.co/storage/v1/object/sign/evidencias/{saved_name}?token=abc",
        )
        upload_request = urlopen.call_args_list[0].args[0]
        self.assertEqual(
            upload_request.full_url,
            f"https://project.supabase.co/storage/v1/object/evidencias/{saved_name}",
        )
        self.assertEqual(upload_request.get_header("Authorization"), "Bearer server-secret")
        self.assertEqual(upload_request.data, b"photo-bytes")

    @override_settings(SUPABASE_STORAGE_ENABLED=False)
    def test_uses_local_filesystem_when_supabase_is_not_configured(self):
        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                storage = EvidenceStorage()
                name = storage.save(
                    "evidence/news/17/photo.jpg",
                    SimpleUploadedFile("photo.jpg", b"photo-bytes", content_type="image/jpeg"),
                )
                self.assertTrue(storage.exists(name))
                with storage.open(name) as saved_file:
                    self.assertEqual(saved_file.read(), b"photo-bytes")
