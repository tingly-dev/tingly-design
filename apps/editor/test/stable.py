"""What keeps the editor browser checks independent of the machine they run on.

Chrome aborts every request in flight with net::ERR_NETWORK_CHANGED when a network interface of the host comes
or goes, loopback requests included; a machine that starts and removes containers does that all the time, and the
check then fails wherever it happens to be ("Failed to fetch dynamically imported module", a mount function that
never appears). No Chrome switch turns this off, so the requests to the server under test are made by Playwright's
own process instead, which is not affected. `shield` is for these scripts (sync API), `shield_context` for the
suites of e2e/ (async API; e2e/common.py puts it on every browser context).
"""
import re

from playwright.async_api import Error as AsyncError
from playwright.sync_api import Error

# The one error that says the machine's network changed, never that the page is wrong
NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED'
LOOPBACK = re.compile(r'^(https?|wss?)://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/')


def shield(page, base):
    """Call right after new_page(): routes registered later come first, and hand over with route.fallback()."""
    def through_playwright(route):
        try:
            if route.request.resource_type == 'eventsource':
                route.continue_()  # never ends, so it cannot be fetched whole; EventSource reconnects by itself
            else:
                # max_retries: a kept-alive connection the server has just closed answers ECONNRESET
                route.fulfill(response=route.fetch(max_redirects=0, max_retries=3, timeout=0))
        except Error:
            try:
                route.abort()  # the server or the page went away
            except Error:
                pass

    page.route(f'{base.rstrip("/")}/**', through_playwright)
    # Vite's reload socket: a dropped one makes its client reload the page mid-check
    page.route_web_socket('**', lambda socket: None)


async def shield_context(context):
    """`shield` for a whole async context and every server on this machine, whatever its port. It is a context
    route, so a page route of the suite comes first; that one hands over with route.fallback(), not continue_()."""
    async def through_playwright(route):
        try:
            if route.request.resource_type == 'eventsource':
                await route.continue_()
            else:
                await route.fulfill(response=await route.fetch(max_redirects=0, max_retries=3, timeout=0))
        except AsyncError:
            try:
                await route.abort()
            except AsyncError:
                pass

    await context.route(LOOPBACK, through_playwright)
    await context.route_web_socket(LOOPBACK, lambda socket: None)
