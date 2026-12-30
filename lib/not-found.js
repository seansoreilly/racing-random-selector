// Served for any path that isn't a page or asset.
const NOT_FOUND_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="robots" content="noindex">
    <title>Page not found - Racing Random Selector</title>
    <link rel="icon" href="/public/sprites/favicon.png" type="image/png">
    <link rel="stylesheet" href="/styles.css">
</head>
<body class="min-h-screen bg-gradient-to-br from-secondary-50 to-secondary-100 font-racing text-secondary-900 antialiased">
    <main class="max-w-md mx-auto px-4 py-16 text-center">
        <div class="panel-racing p-8">
            <p class="text-4xl" aria-hidden="true">🏁</p>
            <h1 class="mt-3 text-2xl font-bold text-secondary-800">Page not found</h1>
            <p class="mt-2 text-secondary-700">That page isn't on the track.</p>
            <a href="/" class="btn-racing mt-6 inline-block">Back to the race</a>
        </div>
    </main>
</body>
</html>`;

module.exports = { NOT_FOUND_PAGE };
