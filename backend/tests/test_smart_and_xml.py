"""Unit tests for SMART parser, libvirt XML console extractor and password hashing."""

from __future__ import annotations

from app.core.security import hash_password, verify_password
from app.services.docker_service import extract_traefik_urls
from app.services.fstab_service import FstabMountService, parse_fstab_text, parse_proc_mounts_text, validate_mountpoint
from app.services.libvirt_service import build_snapshot_xml, parse_domain_console_xml, parse_snapshot_xml
from app.services.sfr_box_service import (
    compute_safe_counter_rate,
    compute_sfr_auth_hash,
    normalize_and_validate_sfr_host,
    parse_sfr_dsl_xml,
    parse_sfr_ftth_xml,
    parse_sfr_system_xml,
    parse_sfr_wan_xml,
)
from app.services.smart_service import parse_smartctl_payload
from app.services.upnp_service import is_safe_lan_url, parse_upnp_device_xml


def test_password_hash_and_verify() -> None:
    hashed = hash_password("Sup3rS3cret!")
    assert hashed.startswith("pbkdf2_sha256$")
    assert verify_password("Sup3rS3cret!", hashed) is True
    assert verify_password("WrongPassword", hashed) is False


def test_parse_smartctl_nvme_critical_alerts() -> None:
    payload = {
        "model_name": "Samsung SSD 980 PRO 1TB",
        "serial_number": "S5GXNX0R111111",
        "device": {"protocol": "NVMe"},
        "user_capacity": {"bytes": 1000204886016},
        "smart_status": {"passed": False},
        "nvme_smart_health_information_log": {
            "temperature": 68,
            "percentage_used": 94,
            "power_on_hours": 18200,
            "media_errors": 3,
        },
    }
    disk = parse_smartctl_payload("/dev/nvme0n1", payload)
    assert disk.smart_status == "FAILED"
    assert disk.temperature_c == 68
    assert disk.wear_level_pct == 94
    assert disk.power_on_hours == 18200
    assert disk.reallocated_sectors == 3
    assert disk.alert_level == "critical"
    assert len(disk.alerts) >= 3


def test_parse_smartctl_sata_healthy() -> None:
    payload = {
        "model_name": "Crucial MX500 1TB",
        "serial_number": "2104E4D88122",
        "device": {"protocol": "ATA"},
        "smart_status": {"passed": True},
        "ata_smart_attributes": {
            "table": [
                {"id": 5, "name": "Reallocated_Sector_Ct", "value": 100, "raw": {"value": 0}},
                {"id": 9, "name": "Power_On_Hours", "value": 100, "raw": {"value": 4520}},
                {"id": 194, "name": "Temperature_Celsius", "value": 64, "raw": {"value": 36}},
                {"id": 202, "name": "Percent_Lifetime_Remain", "value": 92, "raw": {"value": 8}},
            ]
        },
    }
    disk = parse_smartctl_payload("/dev/sda", payload)
    assert disk.smart_status == "PASSED"
    assert disk.temperature_c == 36
    assert disk.power_on_hours == 4520
    assert disk.wear_level_pct == 8
    assert disk.reallocated_sectors == 0
    assert disk.alert_level == "ok"


def test_parse_domain_console_xml_vnc_and_serial() -> None:
    xml = """
    <domain type='kvm'>
      <devices>
        <graphics type='vnc' port='5905' autoport='yes' listen='127.0.0.1'>
          <listen type='address' address='127.0.0.1'/>
        </graphics>
        <serial type='pty'>
          <source path='/dev/pts/3'/>
        </serial>
      </devices>
    </domain>
    """
    caps = parse_domain_console_xml(xml)
    assert caps.vnc_available is True
    assert caps.vnc_index == 0
    assert caps.vnc_port == 5905
    assert caps.vnc_host == "127.0.0.1"
    assert caps.serial_available is True
    assert caps.spice_available is False


def test_parse_domain_console_xml_spice_haos() -> None:
    xml = """
    <domain type='kvm'>
      <devices>
        <graphics type='spice' port='5901' autoport='yes' listen='127.0.0.1'>
          <listen type='address' address='127.0.0.1'/>
        </graphics>
        <console type='pty'/>
      </devices>
    </domain>
    """
    caps = parse_domain_console_xml(xml)
    assert caps.spice_available is True
    assert caps.spice_index == 0
    assert caps.spice_port == 5901
    assert caps.spice_host == "127.0.0.1"
    assert caps.vnc_available is False
    assert caps.serial_available is True


def test_parse_fstab_and_proc_mounts() -> None:
    fstab = """
    # /etc/fstab
    UUID=1111-2222 / ext4 errors=remount-ro 0 1
    /dev/sda1 /mnt/data ext4 defaults 0 2
    /dev/sdb1 /mnt/backup xfs defaults 0 2
    none swap sw 0 0
    """
    entries = parse_fstab_text(fstab)
    assert [e["mountpoint"] for e in entries] == ["/", "/mnt/data", "/mnt/backup"]

    proc_mounts = """
    /dev/nvme0n1p2 / ext4 rw,relatime 0 0
    /dev/sda1 /mnt/data ext4 ro,relatime 0 0
    """
    active = parse_proc_mounts_text(proc_mounts)
    assert active["/"]["device"] == "/dev/nvme0n1p2"
    assert active["/mnt/data"]["options"].startswith("ro")
    assert "/mnt/backup" not in active


def test_network_collector_includes_br0_and_container_veth(tmp_path) -> None:
    from app.core.config import Settings
    from app.services.host_service import HostMetricsService

    proc_dir = tmp_path / "proc" / "1" / "net"
    proc_dir.mkdir(parents=True)
    sys_net = tmp_path / "sys" / "class" / "net"
    (sys_net / "br0" / "bridge").mkdir(parents=True)
    (sys_net / "enp1s0" / "device").mkdir(parents=True)
    (sys_net / "enp1s0" / "master").symlink_to(sys_net / "br0")
    (sys_net / "docker0" / "bridge").mkdir(parents=True)
    (sys_net / "veth1234abcd").mkdir(parents=True)

    dev_file = proc_dir / "dev"
    dev_file.write_text(
        "Inter-|   Receive |  Transmit\n"
        " face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n"
        "    lo: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0\n"
        "   br0: 1000 10 0 0 0 0 0 0 500 5 0 0 0 0 0 0\n"
        "enp1s0: 10000 10 0 0 0 0 0 0 5000 5 0 0 0 0 0 0\n"
        "docker0: 2000 10 0 0 0 0 0 0 1000 5 0 0 0 0 0 0\n"
        "veth1234abcd: 3000 10 0 0 0 0 0 0 6000 5 0 0 0 0 0 0\n",
        encoding="utf-8",
    )

    settings = Settings(
        mock_mode=False,
        irondock_env="test",
        host_proc=str(tmp_path / "proc"),
        host_sys=str(tmp_path / "sys"),
        data_dir=str(tmp_path / "data"),
    )
    svc = HostMetricsService(settings)
    svc.collect_network()  # prime baseline

    # Simulate +10 MB on enp1s0 (slave of br0), +4 MB RX / +2 MB TX on container veth, and +3 MB on virbr0
    svc._last_net_ts -= 2.0  # type: ignore[operator]
    dev_file.write_text(
        "Inter-|   Receive |  Transmit\n"
        " face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n"
        "    lo: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0\n"
        "   br0: 2000 10 0 0 0 0 0 0 1500 5 0 0 0 0 0 0\n"
        "enp1s0: 10010000 10 0 0 0 0 0 0 2005000 5 0 0 0 0 0 0\n"
        "virbr0: 6000000 10 0 0 0 0 0 0 1000000 5 0 0 0 0 0 0\n"
        "docker0: 2000 10 0 0 0 0 0 0 1000 5 0 0 0 0 0 0\n"
        "veth1234abcd: 2003000 10 0 0 0 0 0 0 4006000 5 0 0 0 0 0 0\n",
        encoding="utf-8",
    )
    snap = svc.collect_network()
    by_name = {i.name: i for i in snap.interfaces}
    assert "br0" in by_name and by_name["br0"].kind == "bridge"
    assert "containers" in by_name and by_name["containers"].kind == "containers"
    # br0 reflects L2 traffic crossing its slave enp1s0 (~5 MB/s RX)
    assert by_name["br0"].rx_bytes_per_sec > 4_000_000
    # containers reflects inverted veth traffic (~2 MB/s RX, ~1 MB/s TX) for isolated viewing/comparison
    assert snap.containers_rx_bytes_per_sec > 1_500_000
    assert snap.containers_tx_bytes_per_sec > 800_000
    # Global total counts ONLY br0 (no double-counting with enp1s0, virbr0, docker0 or veth*)!
    assert snap.total_interfaces == ["br0"]
    assert snap.total_rx_bytes_per_sec == by_name["br0"].rx_bytes_per_sec
    assert snap.total_tx_bytes_per_sec == by_name["br0"].tx_bytes_per_sec
    assert snap.total_rx_bytes == by_name["br0"].rx_total_bytes
    assert snap.total_tx_bytes == by_name["br0"].tx_total_bytes


def test_upnp_device_xml_parser_and_ssrf_guard() -> None:
    sample_xml = """<?xml version="1.0"?>
    <root xmlns="urn:schemas-upnp-org:device-1-0">
      <device>
        <friendlyName>Freebox Server Ultra</friendlyName>
        <deviceList>
          <device>
            <serviceList>
              <service>
                <serviceType>urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1</serviceType>
                <controlURL>/upnp/control/WANCommonIFC1</controlURL>
              </service>
            </serviceList>
          </device>
        </deviceList>
      </device>
    </root>"""
    ep = parse_upnp_device_xml("http://192.168.1.254:5678/desc.xml", sample_xml)
    assert ep is not None
    assert ep.friendly_name == "Freebox Server Ultra"
    assert ep.control_url == "http://192.168.1.254:5678/upnp/control/WANCommonIFC1"

    # Anti-SSRF guard: allow private LAN / local router hostnames, reject public IPs & cloud metadata
    assert is_safe_lan_url("http://192.168.1.1:49152/gatedesc.xml") is True
    assert is_safe_lan_url("http://mafreebox.freebox.fr/desc.xml") is True
    assert is_safe_lan_url("http://8.8.8.8/desc.xml") is False
    assert is_safe_lan_url("https://example.com/desc.xml") is False
    assert is_safe_lan_url("file:///etc/shadow") is False


def test_ram_only_and_delayed_disk_flush(tmp_path) -> None:
    from app.core.config import Settings
    from app.models.schemas import TelemetrySettingsUpdate
    from app.services.host_service import HostMetricsService

    settings = Settings(
        mock_mode=False,
        irondock_env="test",
        data_dir=str(tmp_path / "data"),
        metrics_flush_interval_minutes=0,  # RAM-only by default
        upnp_enabled=False,
    )
    svc = HostMetricsService(settings)
    svc._record_24h_sample("all", 1000.0, 500.0)
    svc._dirty = True
    # Automatic or shutdown persist MUST NOT write in RAM-only mode
    assert svc._persist_24h_history(force=False) is False
    assert svc._persist_24h_history(force=True) is False
    assert not (tmp_path / "data" / "bandwidth_24h.json").exists()

    # Manual flush writes explicitly on user demand
    res = svc.flush_history_now()
    assert res.last_disk_flush_at is not None
    assert (tmp_path / "data" / "bandwidth_24h.json").exists()

    # Switch to 48h retention & 120m delayed flush
    updated = svc.update_telemetry_settings(
        TelemetrySettingsUpdate(
            retention_hours=48,
            ram_only=False,
            flush_interval_minutes=120,
            flush_on_shutdown=True,
            upnp_enabled=False,
            upnp_location_url="",
        )
    )
    assert updated.retention_hours == 48
    assert updated.ram_only is False
    assert updated.flush_interval_minutes == 120
    assert svc._history_24h["all"].maxlen == 48 * 60


def test_snapshot_xml_build_and_parse() -> None:
    xml_doc = build_snapshot_xml("snap-before-update", "Test <tag> & notes")
    assert "&lt;tag&gt;" in xml_doc and "&amp;" in xml_doc

    libvirt_xml = """<domainsnapshot>
      <name>snap-01</name>
      <description>Avant upgrade Debian</description>
      <state>running</state>
      <creationTime>1734950400</creationTime>
      <parent><name>snap-base</name></parent>
    </domainsnapshot>"""
    parsed = parse_snapshot_xml(libvirt_xml, is_current=True)
    assert parsed.name == "snap-01"
    assert parsed.description == "Avant upgrade Debian"
    assert parsed.state == "running"
    assert parsed.parent == "snap-base"
    assert parsed.is_current is True


def test_sfr_box_nb6vac_xml_parsers_hmac_rollover_and_security() -> None:
    import pytest

    sys_xml = (
        '<rsp stat="ok" version="1.0">'
        '<system product_id="NB6VAC-FXC-r1" net_infra="ftth" uptime="1635153" '
        'version_mainfirmware="NB6VAC-MAIN-R4.0.45d" temperature="44366"/>'
        "</rsp>"
    )
    sys_info = parse_sfr_system_xml(sys_xml)
    assert sys_info is not None
    assert sys_info["product_id"] == "NB6VAC-FXC-r1"
    assert sys_info["net_infra"] == "ftth"
    assert sys_info["temperature_c"] == 44.4

    wan_xml = (
        '<rsp stat="ok" version="1.0">'
        '<wan status="up" uptime="948" ip_addr="92.184.1.2" infra="ftth" ipv6_addr="2a02::1"/>'
        "</rsp>"
    )
    wan_info = parse_sfr_wan_xml(wan_xml)
    assert wan_info is not None
    assert wan_info["wan_status"] == "up"
    assert wan_info["wan_ip"] == "92.184.1.2"

    dsl_xml = (
        '<rsp stat="ok" version="1.0">'
        '<dsl status="up" linemode="VDSL2" rate_down="55000" rate_up="12000" noise_down="6.5" noise_up="6.2"/>'
        "</rsp>"
    )
    dsl_info = parse_sfr_dsl_xml(dsl_xml)
    assert dsl_info is not None
    assert dsl_info["linemode"] == "VDSL2"
    assert dsl_info["rate_down_kbps"] == 55000
    assert dsl_info["rate_up_kbps"] == 12000

    ftth_xml = '<rsp stat="ok" version="1.0"><ftth status="up" wanfibre="in"/></rsp>'
    ftth_info = parse_sfr_ftth_xml(ftth_xml)
    assert ftth_info == {"ftth_status": "up", "ftth_wanfibre": "in"}

    # DTD / XXE rejection
    xxe = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rsp stat="ok"/>'
    assert parse_sfr_system_xml(xxe) is None
    assert parse_upnp_device_xml("http://192.168.1.1:49152/gatedesc.xml", xxe) is None

    # HMAC-SHA256 auth hash length (2 * 64 hex chars = 128)
    auth_hash = compute_sfr_auth_hash("43f6168e635b9a90", "admin", "secret")
    assert len(auth_hash) == 128

    # Anti-SSRF host validation
    assert normalize_and_validate_sfr_host("192.168.1.1") == "192.168.1.1"
    assert normalize_and_validate_sfr_host("http://192.168.1.1") == "192.168.1.1"
    for bad in ("8.8.8.8", "169.254.169.254", "0.0.0.0", "evil.com", "user:pass@192.168.1.1", "192.168.1.1/api"):
        with pytest.raises(ValueError):
            normalize_and_validate_sfr_host(bad)

    # 32-bit genuine rollover vs NB6VAC mid-counter reset glitch
    near_max = (1 << 32) - 2_000_000
    rollover = compute_safe_counter_rate(near_max, 3_000_000, 2.0)
    assert rollover is not None
    assert rollover[1] == 5_000_000
    # Sudden reset from 100 MB to 0 (not near 4 GiB boundary) MUST be dropped instead of causing a 4 GiB spike!
    assert compute_safe_counter_rate(100_000_000, 1000, 2.0) is None


def test_extract_traefik_urls_and_security() -> None:
    labels = {
        "traefik.enable": "true",
        "traefik.http.routers.app.rule": "Host(`app.example.local`, `alt.example.local`) && PathPrefix(`/ui`)",
        "traefik.http.routers.app.entrypoints": "websecure",
        "traefik.http.routers.app.tls.certresolver": "le",
        "traefik.http.routers.plain.rule": "Host(`plain.example.local`)",
        "traefik.http.routers.plain.entrypoints": "web",
        # Malicious XSS / invalid host & path traversal must be silently dropped
        "traefik.http.routers.evil.rule": "Host(`javascript:alert(1)`) && PathPrefix(`/../etc`)",
        "traefik.http.routers.evil2.rule": "Host(`bad host.local`)",
    }
    urls = extract_traefik_urls(labels)
    assert urls == [
        "https://alt.example.local/ui",
        "https://app.example.local/ui",
        "http://plain.example.local",
    ]

    # Disabled Traefik container returns no URLs
    assert extract_traefik_urls({"traefik.enable": "false", "traefik.http.routers.x.rule": "Host(`x.local`)"}) == []


def test_fstab_mount_validation_and_inhibition() -> None:
    import pytest
    from app.core.config import Settings

    assert validate_mountpoint("/mnt/backup/") == "/mnt/backup"
    assert validate_mountpoint("/") == "/"
    with pytest.raises(ValueError):
        validate_mountpoint("relative/path")
    with pytest.raises(ValueError):
        validate_mountpoint("/mnt/bad\npath")

    svc = FstabMountService(Settings(mock_mode=True, irondock_env="test"))
    before = svc.collect_mounts()
    assert before.alerts_count == 1  # /mnt/hdd-docker is at 84%
    svc.ignore_mount("/mnt/hdd-docker")
    after = svc.collect_mounts()
    assert after.ignored_count == 1
    assert after.alerts_count == 0
    target = next(i for i in after.items if i.mountpoint == "/mnt/hdd-docker")
    assert target.ignored is True
    assert target.alerts == []
    svc.unignore_mount("/mnt/hdd-docker")
    restored = svc.collect_mounts()
    assert restored.ignored_count == 0
    assert restored.alerts_count == 1
