import * as dgram from "dgram";
import * as os from "os";

const MULTICAST_ADDRESS = "224.0.0.251";
const MDNS_PORT = 5353;
const SERVICE_TYPE = "_mimiclocal._tcp.local";
const HTTP_SERVICE_TYPE = "_http._tcp.local";
const ENUMERATION_TYPE = "_services._dns-sd._udp.local";

function localHostname(): string {
    const hostname = os.hostname().toLowerCase().replace(/\.local$/, "")
        .replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").substring(0, 55);
    return (hostname || "mimic-local") + ".local";
}

function serviceInstanceLabel(): string {
    return os.hostname().replace(/[^a-z0-9-]/gi, "-").replace(/^-+|-+$/g, "").substring(0, 48) || "Mimic Local";
}

function encodeName(name: string): Buffer {
    const labels = name.replace(/\.$/, "").split(".");
    const chunks: Buffer[] = [];
    labels.forEach(label => {
        const bytes = Buffer.from(label, "utf8");
        if (bytes.length > 63) throw new Error("Invalid DNS label.");
        chunks.push(Buffer.from([bytes.length]), bytes);
    });
    chunks.push(Buffer.from([0]));
    return Buffer.concat(chunks);
}

function record(name: string, type: number, data: Buffer, cacheFlush: boolean): Buffer {
    const header = Buffer.alloc(10);
    header.writeUInt16BE(type, 0);
    header.writeUInt16BE(cacheFlush ? 0x8001 : 1, 2);
    header.writeUInt32BE(120, 4);
    header.writeUInt16BE(data.length, 8);
    return Buffer.concat([encodeName(name), header, data]);
}

function readName(packet: Buffer, start: number): { name: string, next: number } {
    const labels: string[] = [];
    let offset = start;
    let resumeAt = -1;
    let jumps = 0;
    while (offset < packet.length && jumps++ < 20) {
        const size = packet[offset];
        if (size === 0) {
            offset++;
            break;
        }
        if ((size & 0xc0) === 0xc0) {
            if (offset + 1 >= packet.length) throw new Error("Invalid DNS pointer.");
            const pointer = ((size & 0x3f) << 8) | packet[offset + 1];
            if (resumeAt < 0) resumeAt = offset + 2;
            offset = pointer;
            continue;
        }
        if (offset + size + 1 > packet.length) throw new Error("Invalid DNS label.");
        labels.push(packet.toString("utf8", offset + 1, offset + size + 1));
        offset += size + 1;
    }
    return { name: labels.join(".").toLowerCase(), next: resumeAt < 0 ? offset : resumeAt };
}

function getIpv4Addresses(): string[] {
    const interfaces = os.networkInterfaces();
    const addresses: string[] = [];
    Object.keys(interfaces).forEach(name => {
        (interfaces[name] || []).forEach(item => {
            if (item.family === "IPv4" && !item.internal && addresses.indexOf(item.address) < 0)
                addresses.push(item.address);
        });
    });
    return addresses;
}

function responsePacket(port: number, addresses: string[]): Buffer {
    const host = localHostname();
    const instanceLabel = serviceInstanceLabel();
    const instance = instanceLabel + "." + SERVICE_TYPE;
    const httpInstance = instanceLabel + "." + HTTP_SERVICE_TYPE;
    const serviceEnumeration = encodeName(SERVICE_TYPE);
    const srv = Buffer.alloc(6);
    srv.writeUInt16BE(0, 0);
    srv.writeUInt16BE(0, 2);
    srv.writeUInt16BE(port, 4);
    const txtValue = Buffer.from("path=/", "utf8");
    const txt = Buffer.concat([Buffer.from([txtValue.length]), txtValue]);

    const records: Buffer[] = [
        record(ENUMERATION_TYPE, 12, serviceEnumeration, false),
        record(SERVICE_TYPE, 12, encodeName(instance), false),
        record(HTTP_SERVICE_TYPE, 12, encodeName(httpInstance), false),
        record(instance, 33, Buffer.concat([srv, encodeName(host)]), true),
        record(instance, 16, txt, true),
        record(httpInstance, 33, Buffer.concat([srv, encodeName(host)]), true),
        record(httpInstance, 16, txt, true)
    ];
    addresses.forEach(address => {
        const bytes = Buffer.from(address.split(".").map(part => Number(part)));
        records.push(record(host, 1, bytes, true));
    });

    const header = Buffer.alloc(12);
    header.writeUInt16BE(0, 0);
    header.writeUInt16BE(0x8400, 2); // authoritative multicast response
    header.writeUInt16BE(0, 4);
    header.writeUInt16BE(records.length, 6);
    header.writeUInt16BE(0, 8);
    header.writeUInt16BE(0, 10);
    return Buffer.concat([header].concat(records));
}

/** Advertises the local web service through standard IPv4 mDNS/DNS-SD. */
export class MdnsAdvertiser {
    private socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    private timer: NodeJS.Timer | null = null;
    private joinedInterfaces = new Set<string>();
    private active = true;

    constructor(private port: number) {
        this.socket.on("error", error => console.warn("[mDNS] " + error.message));
        this.socket.on("message", (packet, remote) => this.handleQuery(packet, remote));
        this.socket.bind(MDNS_PORT as any, () => {
            this.socket.setMulticastTTL(255);
            this.refreshInterfaces();
            this.announce();
            this.timer = setInterval(() => {
                this.refreshInterfaces();
                this.announce();
            }, 10000);
        });
    }

    public getHostname(): string {
        return localHostname();
    }

    private refreshInterfaces() {
        const current = new Set(getIpv4Addresses());
        this.joinedInterfaces.forEach(address => {
            if (!current.has(address)) {
                try { this.socket.dropMembership(MULTICAST_ADDRESS, address); } catch (_) { }
                this.joinedInterfaces.delete(address);
            }
        });
        current.forEach(address => {
            if (!this.joinedInterfaces.has(address)) {
                try {
                    this.socket.addMembership(MULTICAST_ADDRESS, address);
                    this.joinedInterfaces.add(address);
                } catch (error) {
                    console.warn("[mDNS] Could not join " + address + ": " + error.message);
                }
            }
        });
    }

    private handleQuery(packet: Buffer, remote: dgram.RemoteInfo) {
        if (!this.active || packet.length < 12) return;
        try {
            const questionCount = packet.readUInt16BE(4);
            let offset = 12;
            let relevant = false;
            for (let i = 0; i < questionCount; i++) {
                const parsed = readName(packet, offset);
                offset = parsed.next + 4;
                if (offset > packet.length) return;
                const name = parsed.name;
                if (name === SERVICE_TYPE || name === HTTP_SERVICE_TYPE || name === ENUMERATION_TYPE
                    || name === localHostname() || name === serviceInstanceLabel().toLowerCase() + "." + SERVICE_TYPE
                    || name === serviceInstanceLabel().toLowerCase() + "." + HTTP_SERVICE_TYPE)
                    relevant = true;
            }
            if (relevant) this.socket.send(responsePacket(this.port, getIpv4Addresses()), remote.port || MDNS_PORT, remote.address);
        } catch (_) { }
    }

    private announce() {
        if (!this.active) return;
        const packet = responsePacket(this.port, getIpv4Addresses());
        this.socket.send(packet, MDNS_PORT, MULTICAST_ADDRESS);
    }

    public close() {
        this.active = false;
        if (this.timer) clearInterval(this.timer);
        try { this.socket.close(); } catch (_) { }
    }
}
