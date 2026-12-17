"""One TLS set-up shared by every https request Starboard makes (DASH-748).

An SSL context holds about 0.7 MB, and urllib made a new one for every opener as it was built: two at start-up
(the app opener and the picture opener) and one more for each opener made for a request. Now one context is made the
first time something goes to an https address, and every opener shares it. It is urllib's own default (certificates
and host names checked, HTTP/1.1 offered), so nothing about a connection changes. Callers that need their own
settings (TLS 1.2 or newer for a news server, sign-in's identity provider, a plug-in's pinned fetch) still make their
own context.
"""
import http.client
import threading
import urllib.request

_lock = threading.Lock()
_context = None


def context():
    """The shared SSL context, made on first use. It is never changed after it is made: callers must not change it."""
    global _context
    if _context is None:
        with _lock:  # nothing is imported under the lock: http.client is already loaded
            if _context is None:
                _context = http.client._create_https_context(http.client.HTTPSConnection._http_vsn)
    return _context


class Handler(urllib.request.HTTPSHandler):
    """urllib's https handler, with the shared context fetched when a request is made instead of a new one built now."""

    def __init__(self, debuglevel=None):
        urllib.request.AbstractHTTPHandler.__init__(
            self, debuglevel if debuglevel is not None else http.client.HTTPSConnection.debuglevel)

    @property
    def _context(self):
        return context()


def opener(*handlers):
    """urllib.request.build_opener with the shared https handler, unless the caller brings its own https handler."""
    own = any(issubclass(h, urllib.request.HTTPSHandler) if isinstance(h, type) else isinstance(h, urllib.request.HTTPSHandler)
              for h in handlers)
    return urllib.request.build_opener(*(handlers if own else (Handler, *handlers)))
