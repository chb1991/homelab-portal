#!/usr/bin/env python3
"""Entrypoint wrapper for Homelab Portal (backward compatible with v1 deployments)."""

from portal.server import main

if __name__ == "__main__":
    main()
