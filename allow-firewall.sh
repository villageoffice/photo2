#!/usr/bin/env bash
# Allows phones on the SAME local network to reach ProScan (TCP ports 8000-8019). Run once.
# Needs sudo. Remove later with:  sudo ufw delete allow ...   (or firewall-cmd --remove-port)

if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16; do
    sudo ufw allow proto tcp from "$net" to any port 8000:8019 comment "ProScan Studio"
  done
  echo "ufw: ports 8000-8019 opened for private networks only."
elif command -v firewall-cmd >/dev/null 2>&1 && sudo firewall-cmd --state >/dev/null 2>&1; then
  sudo firewall-cmd --permanent --add-port=8000-8019/tcp
  sudo firewall-cmd --reload
  echo "firewalld: ports 8000-8019 opened in the default zone."
  echo "To remove: sudo firewall-cmd --permanent --remove-port=8000-8019/tcp && sudo firewall-cmd --reload"
else
  echo "No active ufw or firewalld found, so nothing needs to be opened."
fi
