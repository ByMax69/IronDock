"""Unit tests for SMART parser, libvirt XML console extractor and password hashing."""

from __future__ import annotations

from app.core.security import hash_password, verify_password
from app.services.fstab_service import parse_fstab_text, parse_proc_mounts_text
from app.services.libvirt_service import parse_domain_console_xml
from app.services.smart_service import parse_smartctl_payload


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
