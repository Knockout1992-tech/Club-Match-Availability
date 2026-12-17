
// Render Shell ====================================

function renderShell(
    content,
    showHome = true
) {

    document.getElementById(
        "app"
    ).innerHTML = `

        <div class="app-header">

            <div class="brand">

                <img
                    src="RHRFC.jpg"
                    alt="RHRFC">

                <div>

                    <div class="brand-title">
                        CLUB CHECK-IN
                    </div>

                    <div class="brand-season">
                        Season ${currentSeason}
                    </div>

                </div>

            </div>

            ${
                showHome
                ? `
                    <div class="header-actions">
                        ${Array.isArray(currentUserRoles) && currentUserRoles.includes("first_aider")
                            ? (currentRole === "first_aider"
                                ? ((currentUserRoles.includes("coach") || currentUserRoles.includes("admin"))
                                    ? `
                                        <button class="header-button" onclick="returnToPrimaryRole()">
                                            Back to Dashboard
                                        </button>
                                    `
                                    : "")
                                : `
                                    <button class="header-button" onclick="openFirstAiderManagement()">
                                        First Aider Management
                                    </button>
                                `)
                            : ""}
                        <button class="header-button" onclick="logout()">Logout</button>
                    </div>
                `
                : ""
            }
        </div>

        <main class="page">

            ${content}

        </main>

        <footer class="app-policy-footer">
            <a href="https://rhrufc-mini.pages.dev/policies/" target="_blank" rel="noopener noreferrer">Privacy &amp; Data Protection</a>
        </footer>

    `;

}
