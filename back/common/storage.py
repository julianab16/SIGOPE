import json
import mimetypes
import posixpath
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.exceptions import SuspiciousFileOperation
from django.core.files.base import ContentFile
from django.core.files.storage import FileSystemStorage, Storage
from django.utils.crypto import get_random_string
from django.utils.deconstruct import deconstructible


class SupabaseStorageError(Exception):
    pass


@deconstructible
class EvidenceStorage(Storage):
    SIGNED_URL_TTL = 3600

    @property
    def remote_enabled(self):
        return settings.SUPABASE_STORAGE_ENABLED

    @property
    def local_storage(self):
        return FileSystemStorage()

    def _api_url(self, action, name=None):
        url = f"{settings.SUPABASE_URL.rstrip('/')}/storage/v1/object"
        if action:
            url = f"{url}/{action}"
        if name is not None:
            bucket = quote(settings.SUPABASE_BUCKET, safe="")
            object_name = quote(name, safe="/")
            url = f"{url}/{bucket}/{object_name}"
        return url

    def _request(self, method, url, body=None, content_type=None, allow_not_found=False):
        headers = {
            "apikey": settings.SUPABASE_SECRET_KEY,
            "Authorization": f"Bearer {settings.SUPABASE_SECRET_KEY}",
        }
        if content_type:
            headers["Content-Type"] = content_type
        request = Request(url, data=body, headers=headers, method=method)
        try:
            with urlopen(request, timeout=30) as response:
                return response.status, response.read()
        except HTTPError as error:
            if allow_not_found and error.code == 404:
                return error.code, b""
            raise SupabaseStorageError(
                f"Supabase Storage respondió HTTP {error.code}."
            ) from error
        except URLError as error:
            raise SupabaseStorageError(
                "No se pudo conectar con Supabase Storage."
            ) from error

    def get_available_name(self, name, max_length=None):
        if not self.remote_enabled:
            return self.local_storage.get_available_name(name, max_length)
        directory, filename = posixpath.split(name)
        stem, extension = posixpath.splitext(filename)
        suffix = f"_{get_random_string(8)}{extension}"
        if max_length and len(name) + len(suffix) > max_length:
            stem = stem[: max_length - len(directory) - len(suffix) - (1 if directory else 0)]
        if not stem:
            raise SuspiciousFileOperation("El nombre de archivo excede la longitud máxima.")
        unique_name = f"{stem}{suffix}"
        return posixpath.join(directory, unique_name) if directory else unique_name

    def _save(self, name, content):
        if not self.remote_enabled:
            return self.local_storage._save(name, content)

        content_type = getattr(content, "content_type", None) or mimetypes.guess_type(name)[0] or "application/octet-stream"
        body = b"".join(content.chunks())
        self._request(
            "POST",
            self._api_url("", name),
            body,
            content_type,
        )
        return name

    def _open(self, name, mode="rb"):
        if not self.remote_enabled:
            return self.local_storage._open(name, mode)
        _, body = self._request("GET", self._api_url("authenticated", name))
        return ContentFile(body, name=name)

    def delete(self, name):
        if not self.remote_enabled:
            return self.local_storage.delete(name)
        bucket = quote(settings.SUPABASE_BUCKET, safe="")
        body = json.dumps({"prefixes": [name]}).encode("utf-8")
        self._request(
            "DELETE",
            f"{settings.SUPABASE_URL.rstrip('/')}/storage/v1/object/{bucket}",
            body,
            "application/json",
            allow_not_found=True,
        )

    def exists(self, name):
        if not self.remote_enabled:
            return self.local_storage.exists(name)
        status, _ = self._request(
            "GET",
            self._api_url("info", name),
            allow_not_found=True,
        )
        return status != 404

    def size(self, name):
        if not self.remote_enabled:
            return self.local_storage.size(name)
        _, body = self._request("GET", self._api_url("info", name))
        info = json.loads(body)
        metadata = info.get("metadata") or {}
        size = metadata.get("size", info.get("size"))
        if size is None:
            raise SupabaseStorageError("Supabase Storage no devolvió el tamaño del archivo.")
        return int(size)

    def url(self, name):
        if not self.remote_enabled:
            return self.local_storage.url(name)
        body = json.dumps({"expiresIn": self.SIGNED_URL_TTL}).encode("utf-8")
        _, response = self._request(
            "POST",
            self._api_url("sign", name),
            body,
            "application/json",
        )
        signed_url = json.loads(response).get("signedURL")
        if not signed_url:
            raise SupabaseStorageError("Supabase Storage no devolvió una URL firmada.")
        if urlsplit(signed_url).scheme:
            return signed_url
        parsed_base = urlsplit(settings.SUPABASE_URL)
        origin = urlunsplit((parsed_base.scheme, parsed_base.netloc, "", "", ""))
        if signed_url.startswith("/storage/v1/"):
            return f"{origin}{signed_url}"
        return urljoin(f"{settings.SUPABASE_URL.rstrip('/')}/storage/v1/", signed_url.lstrip("/"))

    def path(self, name):
        if self.remote_enabled:
            raise NotImplementedError("Los archivos de Supabase Storage no tienen una ruta local.")
        return self.local_storage.path(name)
