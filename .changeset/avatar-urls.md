---
"scubatalk-client": patch
---

`account.uploadAvatar` and `account.setAvatarCrop` return real image URLs in `urls`. The site sends each size as a rendered `<a><img></a>` snippet, which was passed through as a broken URL; the SDK now takes the image's `src` (or its largest `srcset` entry) and leaves out sizes without an image.
