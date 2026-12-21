/**
 * Addresses outbound fetches must never reach, and a DNS lookup that refuses them. Shared by link previews (server)
 * and the agents runner (plain Node, so no "server-only" here).
 */
import { lookup as dnsLookup } from "node:dns"
import { BlockList, isIP } from "node:net"

/** Addresses an outbound fetch must never reach (private, loopback, link-local, metadata, multicast...). */
const blocked = new BlockList()
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(net, prefix, "ipv4")
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(net, prefix, "ipv6")

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return blocked.check(address, "ipv4")
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
    if (mapped) return blocked.check(mapped[1], "ipv4")
    return blocked.check(address, "ipv6")
  }
  return true
}

/**
 * DNS lookup used for every connection an outbound agent opens. Checking here (not before fetch) closes the
 * DNS-rebinding gap: the address we vet is the address we connect to.
 */
export function safeLookup(
  hostname: string,
  options: object,
  callback: (err: NodeJS.ErrnoException | null, address: string | { address: string; family: number }[], family?: number) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, [])
    const list = addresses as { address: string; family: number }[]
    if (!list.length || list.some((a) => isBlockedAddress(a.address))) {
      const e: NodeJS.ErrnoException = new Error(`Blocked address for ${hostname}`)
      e.code = "EBLOCKED"
      return callback(e, [])
    }
    if ((options as { all?: boolean }).all) return callback(null, list)
    callback(null, list[0].address, list[0].family)
  })
}
