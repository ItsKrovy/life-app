"""Forward TLS unchanged to the configured test Pusher host after checking SNI."""
import argparse
import asyncio
import re
import socket
import ssl


def relay_context(expected):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)

    def check_name(ssl_object, server_name, _context):
        ssl_object.accepted_name = server_name == expected
        return ssl.ALERT_DESCRIPTION_UNRECOGNIZED_NAME

    context.sni_callback = check_name
    return context


async def checked_hello(reader, context):
    incoming = ssl.MemoryBIO()
    tls = context.wrap_bio(incoming, ssl.MemoryBIO(), server_side=True)
    prefix = bytearray()
    async with asyncio.timeout(5):
        while len(prefix) < 16384:
            chunk = await reader.read(min(4096, 16384 - len(prefix)))
            if not chunk:
                return None
            prefix.extend(chunk)
            incoming.write(chunk)
            try:
                tls.do_handshake()
            except ssl.SSLWantReadError:
                continue
            except ssl.SSLError:
                return prefix if getattr(tls, "accepted_name", False) else None
    return None


async def pipe(reader, writer):
    while chunk := await reader.read(65536):
        writer.write(chunk)
        await writer.drain()


async def forward(client_reader, client, target, context):
    upstream = None
    tasks = []
    try:
        hello = await checked_hello(client_reader, context)
        if hello is None:
            return
        async with asyncio.timeout(10):
            upstream_reader, upstream = await asyncio.open_connection(target, 443, family=socket.AF_INET)
        upstream.write(hello)
        await upstream.drain()
        tasks = [
            asyncio.create_task(pipe(client_reader, upstream)),
            asyncio.create_task(pipe(upstream_reader, client)),
        ]
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    except (OSError, TimeoutError):
        pass
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        client.close()
        if upstream is not None:
            upstream.close()


async def run(target):
    context = relay_context(target)

    async def handle(reader, writer):
        await forward(reader, writer, target, context)

    server = await asyncio.start_server(handle, "127.0.0.1", 18943)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("test_pusher_host")
    args = parser.parse_args()
    if not re.fullmatch(r"ws-[a-z0-9-]+\.pusher\.com", args.test_pusher_host):
        parser.error("Expected the separate Pusher Channels websocket hostname")
    asyncio.run(run(args.test_pusher_host))
