"""Native Linux OS authentication (host /etc/shadow + libcrypt crypt_r & optional PAM)."""

from __future__ import annotations

import ctypes
import ctypes.util
import hmac
import logging
import time
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException, status

from app.core.config import Settings

logger = logging.getLogger("irondock.auth.linux")

DISALLOWED_SHELLS = {
    "/usr/sbin/nologin",
    "/sbin/nologin",
    "/bin/false",
    "/usr/bin/false",
    "/bin/sync",
}


@dataclass(frozen=True)
class LinuxUserRecord:
    username: str
    uid: int
    gid: int
    gecos: str
    shell: str
    groups: set[str]


def _crypt_verify(password: str, shadow_hash: str) -> bool:
    """Verify a password against a Linux shadow hash using libcrypt (supports yescrypt/SHA512/bcrypt)."""
    if not shadow_hash or shadow_hash[0] in {"!", "*"}:
        return False

    lib_name = ctypes.util.find_library("crypt") or "libcrypt.so.1"
    try:
        libcrypt = ctypes.CDLL(lib_name)
    except OSError as exc:
        logger.error("Unable to load libcrypt (%s): %s", lib_name, exc)
        return False

    # Prefer thread-safe crypt_r if available; fall back to crypt
    try:
        class CryptData(ctypes.Structure):
            _fields_ = [("opaque", ctypes.c_char * 32768)]

        crypt_r = libcrypt.crypt_r
        crypt_r.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.POINTER(CryptData)]
        crypt_r.restype = ctypes.c_char_p

        data = CryptData()
        ctypes.memset(ctypes.byref(data), 0, ctypes.sizeof(data))
        result = crypt_r(password.encode("utf-8"), shadow_hash.encode("utf-8"), ctypes.byref(data))
    except AttributeError:
        crypt_fn = libcrypt.crypt
        crypt_fn.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
        crypt_fn.restype = ctypes.c_char_p
        result = crypt_fn(password.encode("utf-8"), shadow_hash.encode("utf-8"))

    if not result:
        return False
    computed = result.decode("utf-8", errors="ignore")
    return hmac.compare_digest(computed, shadow_hash)


def _pam_verify(username: str, password: str, service: str = "login") -> bool:
    """Authenticate against host/container PAM via libpam.so.0 using ctypes."""
    lib_name = ctypes.util.find_library("pam") or "libpam.so.0"
    try:
        libpam = ctypes.CDLL(lib_name)
        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
    except OSError:
        return False

    PAM_PROMPT_ECHO_OFF = 1
    PAM_SUCCESS = 0

    class PamMessage(ctypes.Structure):
        _fields_ = [("msg_style", ctypes.c_int), ("msg", ctypes.c_char_p)]

    class PamResponse(ctypes.Structure):
        _fields_ = [("resp", ctypes.c_char_p), ("resp_retcode", ctypes.c_int)]

    CONV_FUNC = ctypes.CFUNCTYPE(
        ctypes.c_int,
        ctypes.c_int,
        ctypes.POINTER(ctypes.POINTER(PamMessage)),
        ctypes.POINTER(ctypes.POINTER(PamResponse)),
        ctypes.c_void_p,
    )

    class PamConv(ctypes.Structure):
        _fields_ = [("conv", CONV_FUNC), ("appdata_ptr", ctypes.c_void_p)]

    libc.calloc.restype = ctypes.c_void_p
    libc.calloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
    libc.strdup.restype = ctypes.c_void_p
    libc.strdup.argtypes = [ctypes.c_char_p]

    pw_bytes = password.encode("utf-8")

    @CONV_FUNC
    def _conv(n_messages, messages, p_response, _app_data):
        addr = libc.calloc(n_messages, ctypes.sizeof(PamResponse))
        p_response[0] = ctypes.cast(addr, ctypes.POINTER(PamResponse))
        for i in range(n_messages):
            if messages[i].contents.msg_style == PAM_PROMPT_ECHO_OFF:
                p_response[0][i].resp = ctypes.cast(libc.strdup(pw_bytes), ctypes.c_char_p)
                p_response[0][i].resp_retcode = 0
        return 0

    handle = ctypes.c_void_p()
    conv = PamConv(_conv, None)
    retval = libpam.pam_start(service.encode("utf-8"), username.encode("utf-8"), ctypes.byref(conv), ctypes.byref(handle))
    if retval != PAM_SUCCESS:
        return False
    try:
        auth_rc = libpam.pam_authenticate(handle, 0)
        if auth_rc != PAM_SUCCESS:
            return False
        acct_rc = libpam.pam_acct_mgmt(handle, 0)
        return acct_rc == PAM_SUCCESS
    finally:
        libpam.pam_end(handle, retval)


class LinuxAuthenticator:
    """Authenticates native Linux host users and maps Linux groups to IronDock RBAC roles."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._admin_groups = {g.strip() for g in settings.auth_linux_admin_groups.split(",") if g.strip()}
        self._operator_groups = {g.strip() for g in settings.auth_linux_operator_groups.split(",") if g.strip()}
        self._viewer_groups = {g.strip() for g in settings.auth_linux_viewer_groups.split(",") if g.strip()}

    def _etc_file(self, filename: str) -> Path | None:
        for base in (Path(self.settings.auth_linux_etc_dir), Path("/etc")):
            candidate = base / filename
            if candidate.exists():
                return candidate
        return None

    def _lookup_linux_user(self, username: str) -> LinuxUserRecord | None:
        passwd_path = self._etc_file("passwd")
        group_path = self._etc_file("group")
        if not passwd_path:
            return None

        uid = -1
        gid = -1
        gecos = username
        shell = ""
        found = False
        try:
            for line in passwd_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                parts = line.split(":")
                if len(parts) >= 7 and parts[0] == username:
                    uid = int(parts[2])
                    gid = int(parts[3])
                    gecos = parts[4].split(",")[0].strip() or username
                    shell = parts[6].strip()
                    found = True
                    break
        except (OSError, ValueError):
            return None

        if not found:
            return None

        groups: set[str] = set()
        if group_path:
            try:
                for line in group_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                    parts = line.split(":")
                    if len(parts) >= 4:
                        gname = parts[0]
                        ggid = int(parts[2]) if parts[2].isdigit() else -1
                        members = {m.strip() for m in parts[3].split(",") if m.strip()}
                        if ggid == gid or username in members:
                            groups.add(gname)
            except OSError:
                pass

        return LinuxUserRecord(username=username, uid=uid, gid=gid, gecos=gecos, shell=shell, groups=groups)

    def _lookup_shadow_entry(self, username: str) -> tuple[str, int | None] | None:
        shadow_path = self._etc_file("shadow")
        if not shadow_path:
            return None
        try:
            for line in shadow_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                parts = line.split(":")
                if len(parts) >= 8 and parts[0] == username:
                    pw_hash = parts[1].strip()
                    expire_days = int(parts[7]) if parts[7].strip().isdigit() else None
                    return pw_hash, expire_days
        except OSError as exc:
            logger.warning("Cannot read shadow file %s: %s", shadow_path, exc)
        return None

    def _map_role(self, groups: set[str]) -> str | None:
        if groups & self._admin_groups:
            return "admin"
        if groups & self._operator_groups:
            return "operator"
        if groups & self._viewer_groups:
            return "viewer"
        return None

    def authenticate(self, username: str, password: str) -> tuple[str, str, str]:
        """Return (username, role, display_name) or raise HTTP 401/403."""
        if not self.settings.auth_linux_enabled:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="L'authentification par utilisateurs Linux natifs est désactivée.",
            )

        # Demo simulation when MOCK_MODE=true
        if self.settings.mock_mode:
            demo_linux = {
                "sysadmin": ("linux123!", "admin", "Sysadmin Linux (sudo)"),
                "ops-linux": ("linux123!", "operator", "Opérateur Linux (docker/libvirt)"),
            }
            entry = demo_linux.get(username)
            if entry and hmac.compare_digest(password, entry[0]):
                return username, entry[1], entry[2]
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Identifiant ou mot de passe Linux invalide (démo : sysadmin / linux123!).",
            )

        # Reject invalid usernames early (defense-in-depth)
        if not username or len(username) > 64 or ":" in username or "/" in username or "\n" in username:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Identifiant Linux invalide.")

        record = self._lookup_linux_user(username)
        if not record:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Identifiant ou mot de passe Linux incorrect.",
            )

        # Security policy checks: block root unless explicitly allowed, block system/nologin accounts
        if record.uid == 0 and not self.settings.auth_linux_allow_root:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Connexion directe du compte root interdite par la politique de sécurité.",
            )
        if record.uid != 0 and record.uid < self.settings.auth_linux_min_uid:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Les comptes système Linux (UID < 1000) ne sont pas autorisés.",
            )
        if record.shell in DISALLOWED_SHELLS:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Compte Linux sans shell interactif non autorisé.",
            )

        verified = False
        backend = self.settings.auth_linux_backend

        if backend in {"auto", "shadow"}:
            shadow_entry = self._lookup_shadow_entry(username)
            if shadow_entry is not None:
                pw_hash, expire_days = shadow_entry
                if expire_days is not None and expire_days > 0:
                    today_days = int(time.time() // 86400)
                    if today_days >= expire_days:
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail="Compte Linux expiré.",
                        )
                verified = _crypt_verify(password, pw_hash)

        if not verified and backend in {"auto", "pam"}:
            verified = _pam_verify(username, password, service=self.settings.auth_linux_pam_service)

        if not verified:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Identifiant ou mot de passe Linux incorrect.",
            )

        role = self._map_role(record.groups)
        if role is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Utilisateur Linux authentifié mais membre d'aucun groupe autorisé pour IronDock.",
            )

        return record.username, role, f"{record.gecos} (Linux)"
