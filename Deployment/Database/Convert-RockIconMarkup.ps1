<#
.SYNOPSIS
    Rewrites Font Awesome icon classes to Tabler inside stored markup. Dry run by
    default; writes only with -Apply.

.DESCRIPTION
    Convert-RockFontAwesomeToTabler.ps1 finished the columns that hold an icon class
    and nothing else -- IconCssClass and the handful of columns spelled like it.
    What it could not touch is the larger population: Font Awesome written into
    markup, where the class sits inside a block of HTML or Lava that has to come
    back byte-identical apart from the few tokens being changed.

    That is a different operation, not a wider version of the same one, and it is
    worth being explicit about why this script is not a find and replace.

    A Font Awesome name is not only ever an icon. The same characters appear in
    stylesheet rules that make the icon render at all (`.fa-check:before`), in prose
    that documents how to configure a block, and in script that assembles a class
    name from a variable. Replacing the string everywhere it occurs would break the
    first, corrupt the second and silently change the third. So this script never
    searches the document for a name. It finds HTML class attributes, and only
    inside one of those does it look at tokens at all.

    Within a class attribute the rule is all or nothing. Half a conversion -- `ti`
    left beside a `fa-` name that was not in the table -- renders as an empty box,
    which is a worse outcome than the Font Awesome icon continuing to render
    correctly. An attribute either converts completely or is left exactly as it was
    and listed in the review sheet.

    The mapping table is the one Convert-RockFontAwesomeToTabler.ps1 uses, copied
    whole and unaltered. Both scripts have to agree: an icon converted one way in a
    column and another way in markup is a visibly inconsistent site.
    test_icon_markup_conversion.py asserts the two tables are identical, so a change
    to one that is not made to the other fails the build rather than reaching a
    catalog.

.PARAMETER ExpectedCatalog
    The catalog this run is meant for, compared against DB_NAME() after connecting.
    Mandatory: this script rewrites content, and it refuses to guess where.

.PARAMETER ConnectionString
    Optional. Falls back to $env:ROCK_DB_CONNECTION_STRING, then to the RockContext
    entry in the file named by -WebConnectionStringsPath.

.PARAMETER WebConnectionStringsPath
    Optional path to a web.ConnectionStrings.config to read RockContext from.

.PARAMETER Apply
    Write. Without it the script reads, reports and changes nothing.

.PARAMETER RollbackScriptPath
    Where the rollback goes. Defaults to a timestamped file beside this script.

.PARAMETER ReviewSheetPath
    Where the per-attribute before/after sheet goes. This is the artefact a human
    reads before deciding to apply.

.PARAMETER Table
    Optional filter, matched against the target's table name. Narrows a dry run to
    one table while a change is being reviewed.

.EXAMPLE
    # What would change, and nothing else.
    .\Convert-RockIconMarkup.ps1 -ExpectedCatalog RockConnectProd `
        -WebConnectionStringsPath C:\inetpub\wwwroot\web.ConnectionStrings.config

.EXAMPLE
    # One table at a time, which is how this should be reviewed.
    .\Convert-RockIconMarkup.ps1 -ExpectedCatalog RockConnectProd -Table HtmlContent `
        -WebConnectionStringsPath C:\inetpub\wwwroot\web.ConnectionStrings.config
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]
    $ExpectedCatalog,

    [Parameter(Mandatory = $false)]
    [string]
    $ConnectionString,

    [Parameter(Mandatory = $false)]
    [string]
    $WebConnectionStringsPath,

    [Parameter(Mandatory = $false)]
    [switch]
    $Apply,

    [Parameter(Mandatory = $false)]
    [string]
    $RollbackScriptPath,

    [Parameter(Mandatory = $false)]
    [string]
    $ReviewSheetPath,

    [Parameter(Mandatory = $false)]
    [string]
    $Table,

    [Parameter(Mandatory = $false)]
    [int]
    $CommandTimeoutSeconds = 600
)

$ErrorActionPreference = 'Stop'

$conversionTable = @{
    'fa fa fa-file-import'           = 'ti ti-file-import'
    'fa fa-apple'                    = 'ti ti-apple'
    'fa fa-cloud-upload'             = 'ti ti-cloud-upload'
    'fa fa-dashboard'                = 'ti ti-dashboard'
    'fa fa-exchange-alt'             = 'ti ti-arrows-right-left'
    'fa fa-eye'                      = 'ti ti-eye'
    'fa fa-file-import'              = 'ti ti-file-import'
    'fa fa-filter'                   = 'ti ti-filter'
    'fa fa-lock'                     = 'ti ti-lock'
    'fa fa-medkit'                   = 'ti ti-first-aid-kit'
    'fa fa-shield-check'             = 'ti ti-shield-check'
    'fa fa-spade'                    = 'ti ti-spade'
    'fa fa-stars'                    = 'ti ti-stars'
    'fa-cash-register'               = 'ti ti-cash-register'
    'fa-church'                      = 'ti ti-building-church'
    'fa-credit-card'                 = 'ti ti-credit-card'
    'fa-desktop'                     = 'ti ti-device-desktop'
    'fa-dollar-sign'                 = 'ti ti-currency-dollar'
    'fa-file-contract'               = 'ti ti-file-dollar'
    'fa-fw fas fa-arrow-up'          = 'ti ti-arrow-up fa-fw'
    'fa-fw fas fa-chevron-circle-up' = 'ti ti-circle-chevron-up fa-fw'
    'fa-fw fas fa-chevron-up'        = 'ti ti-chevron-up fa-fw'
    'fa-mobile-alt'                  = 'ti ti-device-mobile'
    'fa-money-bill'                  = 'ti ti-cash'
    'fa-question'                    = 'ti ti-question-mark'
    'fa-sms'                         = 'ti ti-device-mobile-message'
    'fa-university'                  = 'ti ti-building-bank'
    'fad fa-map-marked-alt'          = 'ti ti-map-2'
    'fal fa-calendar-star'           = 'ti ti-calendar-star'
    'fal fa-chair'                   = 'ti ti-armchair'
    'fal fa-comment-alt'             = 'ti ti-message'
    'fal fa-user'                    = 'ti ti-user'
    'fal fa-users'                   = 'ti ti-users'
    'far fa-birthday-cake'           = 'ti ti-cake'
    'far fa-browser'                 = 'ti ti-browser'
    'far fa-chair'                   = 'ti ti-armchair'
    'far fa-circle'                  = 'ti ti-circle'
    'far fa-cloud-upload-alt'        = 'ti ti-cloud-upload'
    'far fa-cogs'                    = 'ti ti-settings-cog'
    'far fa-envelope-square'         = 'ti ti-inbox'
    'far fa-file'                    = 'ti ti-file'
    'far fa-hashtag'                 = 'ti ti-hash'
    'far fa-heart'                   = 'ti ti-heart'
    'far fa-network-wired'           = 'ti ti-schema'
    'far fa-print'                   = 'ti ti-printer'
    'far fa-shield-check'            = 'ti ti-shield-check'
    'far fa-upload'                  = 'ti ti-upload'
    'far fa-wine-bottle'             = 'ti ti-bottle'
    'fas  fa-sparkles'               = 'ti ti-sparkles'
    'fas fa-address-book'            = 'ti ti-address-book'
    'fas fa-archive'                 = 'ti ti-archive'
    'fas fa-arrow-up'                = 'ti ti-arrow-up'
    'fas fa-baby-carriage'           = 'ti ti-baby-carriage'
    'fas fa-bank'                    = 'ti ti-building-bank'
    'fas fa-bar-chart'               = 'ti ti-chart-bar'
    'fas fa-bible'                   = 'ti ti-bible'
    'fas fa-biking'                  = 'ti ti-bike'
    'fas fa-bolt'                    = 'ti ti-bolt'
    'fas fa-book'                    = 'ti ti-book'
    'fas fa-book-open'               = 'ti ti-book'
    'fas fa-book-reader'             = 'ti ti-book'
    'fas fa-briefcase-medical'       = 'ti ti-first-aid-kit'
    'fas fa-bug'                     = 'ti ti-bug'
    'fas fa-bullhorn'                = 'ti ti-speakerphone'
    'fas fa-calendar'                = 'ti ti-calendar'
    'fas fa-calendar-alt'            = 'ti ti-calendar-month'
    'fas fa-calendar-check'          = 'ti ti-calendar-check'
    'fas fa-calendar-day'            = 'ti ti-calendar-event'
    'fas fa-calendar-exclamation'    = 'ti ti-calendar-exclamation'
    'fas fa-calendar-star'           = 'ti ti-calendar-star'
    'fas fa-calendar-week'           = 'ti ti-calendar-week'
    'fas fa-camera'                  = 'ti ti-camera'
    'fas fa-campfire'                = 'ti ti-campfire'
    'fas fa-campground'              = 'ti ti-tent'
    'fas fa-car'                     = 'ti ti-car'
    'fas fa-car-side'                = 'ti ti-car'
    'fas fa-caret-up'                = 'ti ti-caret-up'
    'fas fa-chair'                   = 'ti ti-armchair'
    'fas fa-chart-bar'               = 'ti ti-chart-bar'
    'fas fa-chart-line'              = 'ti ti-chart-line'
    'fas fa-chart-pie'               = 'ti ti-chart-pie'
    'fas fa-check'                   = 'ti ti-check'
    'fas fa-check-square-o'          = 'ti ti-square-check'
    'fas fa-chevron-circle-right'    = 'ti ti-circle-chevron-right'
    'fas fa-chevron-circle-up'       = 'ti ti-circle-chevron-up'
    'fas fa-chevron-up'              = 'ti ti-chevron-up'
    'fas fa-child'                   = 'ti ti-user-screen'
    'fas fa-church'                  = 'ti ti-building-church'
    'fas fa-circle'                  = 'ti ti-circle'
    'fas fa-city'                    = 'ti ti-building-skyscraper'
    'fas fa-clipboard'               = 'ti ti-clipboard'
    'fas fa-clipboard-check'         = 'ti ti-clipboard-check'
    'fas fa-clipboard-list'          = 'ti ti-clipboard-list'
    'fas fa-cloud-upload-alt'        = 'ti ti-cloud-upload'
    'fas fa-cogs'                    = 'ti ti-settings-cog'
    'fas fa-comment'                 = 'ti ti-message'
    'fas fa-comment-alt'             = 'ti ti-message'
    'fas fa-comments'                = 'ti ti-messages'
    'fas fa-compress'                = 'ti ti-minimize'
    'fas fa-couch'                   = 'ti ti-sofa'
    'fas fa-cross'                   = 'ti ti-cross'
    'fas fa-cubes'                   = 'ti ti-packages'
    'fas fa-cut'                     = 'ti ti-cut'
    'fas fa-door-open'               = 'ti ti-door-enter'
    'fas fa-dumbbell'                = 'ti ti-barbell'
    'fas fa-edit'                    = 'ti ti-edit'
    'fas fa-envelope'                = 'ti ti-mail'
    'fas fa-envelope-open-text'      = 'ti ti-mail-opened'
    'fas fa-exchange'                = 'ti ti-switch-3'
    'fas fa-exchange-alt'            = 'ti ti-arrows-right-left'
    'fas fa-exclamation-circle'      = 'ti ti-exclamation-circle'
    'fas fa-exclamation-triangle'    = 'ti ti-alert-triangle'
    'fas fa-file-alt'                = 'ti ti-file'
    'fas fa-file-check'              = 'ti ti-file-check'
    'fas fa-file-code'               = 'ti ti-file-code'
    'fas fa-file-contract'           = 'ti ti-file-dollar'
    'fas fa-file-search'             = 'ti ti-file-search'
    'fas fa-film'                    = 'ti ti-movie'
    'fas fa-filter'                  = 'ti ti-filter'
    'fas fa-fire'                    = 'ti ti-flame'
    'fas fa-fist-raised'             = 'ti ti-hand-grab'
    'fas fa-folder'                  = 'ti ti-folder'
    'fas fa-folder-minus'            = 'ti ti-folder-minus'
    'fas fa-folder-open'             = 'ti ti-folder-open'
    'fas fa-folder-plus'             = 'ti ti-folder-plus'
    'fas fa-forward'                 = 'ti ti-player-track-next'
    'fas fa-gear'                    = 'ti ti-settings'
    'fas fa-globe'                   = 'ti ti-globe'
    'fas fa-greater-than'            = 'ti ti-math-greater'
    'fas fa-group'                   = 'ti ti-users'
    'fas fa-handshake'               = 'ti ti-heart-handshake'
    'fas fa-hashtag'                 = 'ti ti-hash'
    'fas fa-heart'                   = 'ti ti-heart'
    'fas fa-hiking'                  = 'ti ti-trekking'
    'fas fa-history'                 = 'ti ti-history'
    'fas fa-home'                    = 'ti ti-home'
    'fas fa-hourglass-end'           = 'ti ti-hourglass-low'
    'fas fa-id-card'                 = 'ti ti-id'
    'fas fa-info-circle'             = 'ti ti-info-circle'
    'fas fa-layer-group'             = 'ti ti-stack'
    'fas fa-leaf'                    = 'ti ti-leaf'
    'fas fa-lightbulb'               = 'ti ti-bulb'
    'fas fa-link'                    = 'ti ti-link'
    'fas fa-list'                    = 'ti ti-list'
    'fas fa-list-alt'                = 'ti ti-list-details'
    'fas fa-list-ol'                 = 'ti ti-list-numbers'
    'fas fa-location-arrow'          = 'ti ti-location'
    'fas fa-lock'                    = 'ti ti-lock'
    'fas fa-magic'                   = 'ti ti-wand'
    'fas fa-map-marked-alt'          = 'ti ti-map-2'
    'fas fa-map-marker-alt'          = 'ti ti-map-pin'
    'fas fa-message'                 = 'ti ti-message'
    'fas fa-mobile'                  = 'ti ti-device-mobile'
    'fas fa-mobile-alt'              = 'ti ti-device-mobile'
    'fas fa-mug-hot'                 = 'ti ti-coffee'
    'fas fa-music'                   = 'ti ti-music'
    'fas fa-paint'                   = 'ti ti-paint'
    'fas fa-palette'                 = 'ti ti-palette'
    'fas fa-pencil-ruler'            = 'ti ti-edit'
    'fas fa-people-arrows'           = 'ti ti-friends'
    'fas fa-people-carry'            = 'ti ti-package-export'
    'fas fa-phone'                   = 'ti ti-phone'
    'fas fa-pizza-slice'             = 'ti ti-pizza'
    'fas fa-play-circle'             = 'ti ti-player-play'
    'fas fa-plug'                    = 'ti ti-plug'
    'fas fa-plus'                    = 'ti ti-plus'
    'fas fa-plus-circle'             = 'ti ti-circle-plus'
    'fas fa-poll-h'                  = 'ti ti-notes'
    'fas fa-pray'                    = 'ti ti-pray'
    'fas fa-praying-hands'           = 'ti ti-pray'
    'fas fa-prescription'            = 'ti ti-prescription'
    'fas fa-question-circle'         = 'ti ti-zoom-question'
    'fas fa-report'                  = 'ti ti-report'
    'fas fa-road'                    = 'ti ti-road'
    'fas fa-running'                 = 'ti ti-run'
    'fas fa-school'                  = 'ti ti-school'
    'fas fa-scroll'                  = 'ti ti-contract'
    'fas fa-search'                  = 'ti ti-search'
    'fas fa-search-dollar'           = 'ti ti-zoom-money'
    'fas fa-seedling'                = 'ti ti-seedling'
    'fas fa-shield'                  = 'ti ti-shield-half'
    'fas fa-shield-check'            = 'ti ti-shield-check'
    'fas fa-shopping-cart'           = 'ti ti-shopping-cart'
    'fas fa-sliders-h'               = 'ti ti-adjustments-horizontal'
    'fas fa-sms'                     = 'ti ti-device-mobile-message'
    'fas fa-spa'                     = 'ti ti-flower'
    'fas fa-sparkles'                = 'ti ti-sparkles'
    'fas fa-spinner'                 = 'ti ti-rotate-2'
    'fas fa-stars'                   = 'ti ti-stars'
    'fas fa-sticky-note'             = 'ti ti-sticker-2'
    'fas fa-sun'                     = 'ti ti-sun'
    'fas fa-sync'                    = 'ti ti-refresh'
    'fas fa-table-tennis'            = 'ti ti-ping-pong'
    'fas fa-tachometer-alt'          = 'ti ti-brand-speedtest'
    'fas fa-tag'                     = 'ti ti-tag'
    'fas fa-tags'                    = 'ti ti-tags'
    'fas fa-th-list'                 = 'ti ti-table'
    'fas fa-ticket-alt'              = 'ti ti-ticket'
    'fas fa-tint'                    = 'ti ti-droplet'
    'fas fa-tools'                   = 'ti ti-tools'
    'fas fa-tshirt'                  = 'ti ti-shirt'
    'fas fa-university'              = 'ti ti-building-bank'
    'fas fa-user'                    = 'ti ti-user'
    'fas fa-user-alt-slash'          = 'ti ti-user-off'
    'fas fa-user-check'              = 'ti ti-user-check'
    'fas fa-user-circle'             = 'ti ti-user-circle'
    'fas fa-user-cog'                = 'ti ti-user-cog'
    'fas fa-user-edit'               = 'ti ti-user-edit'
    'fas fa-user-friends'            = 'ti ti-users'
    'fas fa-user-lock'               = 'ti ti-user-shield'
    'fas fa-user-plus'               = 'ti ti-user-plus'
    'fas fa-user-secret'             = 'ti ti-spy'
    'fas fa-user-shield'             = 'ti ti-user-shield'
    'fas fa-user-tag'                = 'ti ti-user-dollar'
    'fas fa-users'                   = 'ti ti-users'
    'fas fa-utensils'                = 'ti ti-tools-kitchen-2'
    'fas fa-vial'                    = 'ti ti-test-pipe'
    'fas fa-video'                   = 'ti ti-video'
    'fas fa-video-plus'              = 'ti ti-video-plus'
    'fas fa-walking'                 = 'ti ti-walk'
    'fas fa-water'                   = 'ti ti-ripple'
    'fas fa-yin-yang'                = 'ti ti-yin-yang'

    # ---------------------------------------------------------------------
    # Supplied by Passion staff on 2026-09-17, then validated: every target
    # below was confirmed to exist in the shipped Tabler font before it was
    # written here. Four of the supplied targets named a class Tabler does
    # not carry and were dropped rather than guessed at; six typos in the
    # sheet were corrected against the real class list.
    # ---------------------------------------------------------------------
    'fa fa-500px'                       = 'ti ti-square-number-5'
    'fa fa-boxing-glove'                = 'ti ti-hand-grab'
    'fa fa-cc-stripe'                   = 'ti ti-brand-stripe'
    'fa fa-clipboard-user'              = 'ti ti-clipboard-heart'
    'fa fa-code-fork'                   = 'ti ti-git-branch'
    'fa fa-commenting-o'                = 'ti ti-message-dots'
    'fa fa-dollar'                      = 'ti ti-currency-dollar'
    'fa fa-email'                       = 'ti ti-mail'
    'fa fa-exclamation-triangle'        = 'ti ti-alert-triangle'
    'fa fa-hand-holding'                = 'ti ti-empathize'
    'fa fa-hand-holding-heart'          = 'ti ti-heart-handshake'
    'fa fa-hand-paper-o'                = 'ti ti-hand-stop'
    'fa fa-handshake-o'                 = 'ti ti-user-heart'
    'fa fa-hospital-o'                  = 'ti ti-building-hospital'
    'fa fa-long-arrow-right'            = 'ti ti-arrow-narrow-right'
    'fa fa-pen-fancy'                   = 'ti ti-writing-sign'
    'fa fa-ramp-loading'                = 'ti ti-compass'
    'fa fa-rocket-launch'               = 'ti ti-rocket'
    'fa fa-ruler-triangle'              = 'ti ti-ruler'
    'fa fa-searchengin'                 = 'ti ti-input-search'
    'fa fa-venus-mars'                  = 'ti ti-friends'
    'fa fa-wordpress'                   = 'ti ti-brand-wordpress'
    'fa-apple-pay'                      = 'ti ti-brand-apple'
    'fa-google-pay'                     = 'ti ti-brand-google'
    'fa-hand-holding-usd'               = 'ti ti-moneybag-heart'
    'fa-money-check'                    = 'ti ti-cash-banknote'
    'fa-solid fa-money-bill-transfer'   = 'ti ti-transfer'
    'fab fa-slack'                      = 'ti ti-brand-slack'
    'fal fa-hand-holding-heart'         = 'ti ti-heart-handshake'
    'far fa-boxing-glove'               = 'ti ti-hand-grab'
    'far fa-calendar-edit'              = 'ti ti-calendar-up'
    'far fa-comment-alt-lines'          = 'ti ti-message'
    'far fa-users-cog'                  = 'ti ti-user-cog'
    'fas fa-badge-check'                = 'ti ti-rosette-discount-check'
    'fas fa-baseball'                   = 'ti ti-ball-baseball'
    'fas fa-bow-arrow'                  = 'ti ti-bow'
    'fas fa-box-check'                  = 'ti ti-package'
    'fas fa-box-full'                   = 'ti ti-package'
    'fas fa-box-open'                   = 'ti ti-package-import'
    'fas fa-box-usd'                    = 'ti ti-receipt-dollar'
    'fas fa-boxing-glove'               = 'ti ti-hand-grab'
    'fas fa-calendar-edit'              = 'ti ti-calendar-week'
    'fas fa-car-building'               = 'ti ti-building-cog'
    'fas fa-caret-circle-right'         = 'ti ti-caret-right'
    'fas fa-cars'                       = 'ti ti-parking-circle'
    'fas fa-cctv'                       = 'ti ti-shield-lock'
    'fas fa-chart'                      = 'ti ti-chart-bar'
    'fas fa-chart-network'              = 'ti ti-chart-dots-3'
    'fas fa-circle-notch'               = 'ti ti-circle-dashed'
    'fas fa-clipboard-list-check'       = 'ti ti-clipboard-list'
    'fas fa-clipboard-user'             = 'ti ti-clipboard-heart'
    'fas fa-clouds'                     = 'ti ti-cloud-fog'
    'fas fa-comment-check'              = 'ti ti-message-plus'
    'fas fa-comment-exclamation'        = 'ti ti-message-report'
    'fas fa-comment-lines'              = 'ti ti-message'
    'fas fa-comments-dollar'            = 'ti ti-receipt-dollar'
    'fas fa-computer'                   = 'ti ti-device-desktop'
    'fas fa-computer-classic'           = 'ti ti-device-desktop'
    'fas fa-construction'               = 'ti ti-barrier-block'
    'fas fa-debug'                      = 'ti ti-bug-off'
    'fas fa-do-not-enter'               = 'ti ti-ban'
    'fas fa-email'                      = 'ti ti-mail'
    'fas fa-file-chart-line'            = 'ti ti-file-analytics'
    'fas fa-file-chart-pie'             = 'ti ti-file-chart'
    'fas fa-file-exclamation'           = 'ti ti-file-alert'
    'fas fa-file-user'                  = 'ti ti-user-square'
    'fas fa-flower-daffodil'            = 'ti ti-macro'
    'fas fa-flower-tulip'               = 'ti ti-macro'
    'fas fa-game-board'                 = 'ti ti-tic-tac'
    'fas fa-globe-stand'                = 'ti ti-globe'
    'fas fa-hand-holding-heart'         = 'ti ti-heart-handshake'
    'fas fa-hand-holding-usd'           = 'ti ti-moneybag-heart'
    'fas fa-hands-heart'                = 'ti ti-heart-handshake'
    'fas fa-handshake-alt'              = 'ti ti-user-heart'
    'fas fa-heart-square'               = 'ti ti-hearts'
    'fas fa-images'                     = 'ti ti-library-photo'
    'fas fa-inbox-out'                  = 'ti ti-mailbox'
    'fas fa-laptop-code'                = 'ti ti-device-desktop-code'
    'fas fa-lightbulb-exclamation'      = 'ti ti-message-2-exclamation'
    'fas fa-lightbulb-on'               = 'ti ti-bulb'
    'fas fa-money-check-edit-alt'       = 'ti ti-receipt-dollar'
    'fas fa-music-alt'                  = 'ti ti-music'
    'fas fa-music-note'                 = 'ti ti-file-music'
    'fas fa-person-dolly'               = 'ti ti-trolley'
    'fas fa-poll-people'                = 'ti ti-list-details'
    'fas fa-racquet'                    = 'ti ti-ball-tennis'
    'fas fa-ruler-triangle'             = 'ti ti-ruler'
    'fas fa-scroll-old'                 = 'ti ti-file-time'
    'fas fa-shield-cross'               = 'ti ti-cross'
    'fas fa-smile-plus'                 = 'ti ti-mood-plus'
    'fas fa-solar-system'               = 'ti ti-api'
    'fas fa-stats'                      = 'ti ti-chart-dots'
    'fas fa-tachometer-fast'            = 'ti ti-dashboard'
    'fas fa-taco'                       = 'ti ti-burger'
    'fas fa-toilet'                     = 'ti ti-toilet-paper'
    'fas fa-tombstone'                  = 'ti ti-grave-2'
    'fas fa-toolbox'                    = 'ti ti-tool'
    'fas fa-tree-alt'                   = 'ti ti-tree'
    'fas fa-tree-christmas'             = 'ti ti-christmas-tree'
    'fas fa-universal-access'           = 'ti ti-accessible'
    'fas fa-usd-circle'                 = 'ti ti-coin'
    'fas fa-user-graduate'              = 'ti ti-school'
    'fas fa-user-tie'                   = 'ti ti-tie'
    'fas fa-users-class'                = 'ti ti-chalkboard-teacher'
    'fas fa-users-cog'                  = 'ti ti-user-bolt'
    'fas fa-watch'                      = 'ti ti-device-watch'
}
# ---------------------------------------------------------------------------
# Font Awesome name to Tabler name, for the markup pass.
#
# The weighted table above is shared byte for byte with the column conversion and
# covers the 288 names that turned up as whole column values. Markup draws on a far
# wider vocabulary: the first dry run against production left 533 class attributes
# unconverted, and the largest single reason was fa-chevron-down, which the weighted
# table simply does not contain.
#
# This map is the union of two sources:
#
#   1. __IconTransition, the mapping table Rock 19 ships and its own icon migration
#      joins against. 878 names, no name mapping to two different glyphs. Read out
#      of production, where Repair-RockTablerIconClasses.ps1 had already corrected
#      the five rows that named a Tabler class the shipped font does not have.
#   2. The names derived from the weighted table above, which adds 110 Font Awesome
#      Pro names that Rock's table does not cover.
#
# Where the two overlap they agree on every one of the 178 shared names, so nothing
# here is a judgement call between them.
#
# fa-calendar-edit and fa-users-cog are deliberately absent. The weighted table gives
# them different glyphs for different weights, and neither source can say which was
# meant from the bare name, so they stay reportable rather than guessed.
#
# Every value here names a class that exists in the shipped font. That is not a
# claim to take on trust: MarkupIconConversion.Tests.ps1 re-checks all 987 of them
# against Rock.Frontend.Styles/src/styles/styles-v2/icons/tabler-icon.css on every
# run, because a Tabler class that does not exist renders as nothing at all, which
# is worse than the Font Awesome icon it replaced.
# ---------------------------------------------------------------------------
$iconNameMap = @{
    'fa-500px'                       = 'ti-square-number-5'
    'fa-ad'                          = 'ti-ad'
    'fa-address-book'                = 'ti-address-book'
    'fa-address-card'                = 'ti-id'
    'fa-adjust'                      = 'ti-circle-half-2'
    'fa-air-freshener'               = 'ti-spray'
    'fa-align-center'                = 'ti-align-center'
    'fa-align-justify'               = 'ti-align-justified'
    'fa-align-left'                  = 'ti-align-left'
    'fa-align-right'                 = 'ti-align-right'
    'fa-allergies'                   = 'ti-alert-hexagon'
    'fa-ambulance'                   = 'ti-ambulance'
    'fa-anchor'                      = 'ti-anchor'
    'fa-angle-double-down'           = 'ti-chevrons-down'
    'fa-angle-double-left'           = 'ti-chevrons-left'
    'fa-angle-double-right'          = 'ti-chevrons-right'
    'fa-angle-double-up'             = 'ti-chevrons-up'
    'fa-angle-down'                  = 'ti-chevron-down'
    'fa-angle-left'                  = 'ti-chevron-left'
    'fa-angle-right'                 = 'ti-chevron-right'
    'fa-angle-up'                    = 'ti-chevron-up'
    'fa-angry'                       = 'ti-mood-angry'
    'fa-ankh'                        = 'ti-ankh'
    'fa-apple'                       = 'ti-apple'
    'fa-apple-alt'                   = 'ti-apple'
    'fa-apple-pay'                   = 'ti-brand-apple'
    'fa-archive'                     = 'ti-archive'
    'fa-archway'                     = 'ti-building-arch'
    'fa-area-chart'                  = 'ti-chart-area'
    'fa-arrow-alt-circle-down'       = 'ti-circle-arrow-down'
    'fa-arrow-alt-circle-left'       = 'ti-circle-arrow-left'
    'fa-arrow-alt-circle-right'      = 'ti-circle-arrow-right'
    'fa-arrow-alt-circle-up'         = 'ti-circle-arrow-up'
    'fa-arrow-circle-down'           = 'ti-circle-arrow-down'
    'fa-arrow-circle-left'           = 'ti-circle-arrow-left'
    'fa-arrow-circle-o-down'         = 'ti-circle-arrow-down'
    'fa-arrow-circle-o-left'         = 'ti-circle-arrow-left'
    'fa-arrow-circle-o-right'        = 'ti-circle-arrow-right'
    'fa-arrow-circle-o-up'           = 'ti-circle-arrow-up'
    'fa-arrow-circle-right'          = 'ti-circle-arrow-right'
    'fa-arrow-circle-up'             = 'ti-circle-arrow-up'
    'fa-arrow-down'                  = 'ti-arrow-down'
    'fa-arrow-left'                  = 'ti-arrow-left'
    'fa-arrow-right'                 = 'ti-arrow-right'
    'fa-arrow-up'                    = 'ti-arrow-up'
    'fa-arrows-alt'                  = 'ti-arrows-move'
    'fa-arrows-alt-h'                = 'ti-arrows-horizontal'
    'fa-arrows-alt-v'                = 'ti-arrows-vertical'
    'fa-assistive-listening-systems' = 'ti-ear'
    'fa-asterisk'                    = 'ti-asterisk'
    'fa-at'                          = 'ti-at'
    'fa-atlas'                       = 'ti-map-2'
    'fa-atom'                        = 'ti-atom'
    'fa-audio-description'           = 'ti-badge-ad'
    'fa-award'                       = 'ti-award'
    'fa-baby'                        = 'ti-baby-bottle'
    'fa-baby-carriage'               = 'ti-baby-carriage'
    'fa-backspace'                   = 'ti-backspace'
    'fa-backward'                    = 'ti-player-track-prev'
    'fa-bacon'                       = 'ti-pig'
    'fa-bacteria'                    = 'ti-virus'
    'fa-bacterium'                   = 'ti-virus'
    'fa-badge-check'                 = 'ti-rosette-discount-check'
    'fa-balance-scale'               = 'ti-scale'
    'fa-balance-scale-left'          = 'ti-scale'
    'fa-balance-scale-right'         = 'ti-scale'
    'fa-ban'                         = 'ti-ban'
    'fa-band-aid'                    = 'ti-bandage'
    'fa-bank'                        = 'ti-building-bank'
    'fa-bar-chart'                   = 'ti-chart-bar'
    'fa-barcode'                     = 'ti-barcode'
    'fa-bars'                        = 'ti-menu-2'
    'fa-baseball'                    = 'ti-ball-baseball'
    'fa-baseball-ball'               = 'ti-ball-baseball'
    'fa-basketball-ball'             = 'ti-ball-basketball'
    'fa-bath'                        = 'ti-bath'
    'fa-battery-empty'               = 'ti-battery'
    'fa-battery-full'                = 'ti-battery-4'
    'fa-battery-half'                = 'ti-battery-2'
    'fa-battery-quarter'             = 'ti-battery-1'
    'fa-battery-three-quarters'      = 'ti-battery-3'
    'fa-bed'                         = 'ti-bed'
    'fa-beer'                        = 'ti-beer'
    'fa-bell'                        = 'ti-bell'
    'fa-bell-o'                      = 'ti-bell'
    'fa-bell-slash'                  = 'ti-bell-off'
    'fa-bell-slash-o'                = 'ti-bell-off'
    'fa-bezier-curve'                = 'ti-vector-bezier'
    'fa-bible'                       = 'ti-bible'
    'fa-bicycle'                     = 'ti-motorbike'
    'fa-biking'                      = 'ti-bike'
    'fa-binoculars'                  = 'ti-binoculars'
    'fa-biohazard'                   = 'ti-biohazard'
    'fa-birthday-cake'               = 'ti-cake'
    'fa-blender'                     = 'ti-blender'
    'fa-blog'                        = 'ti-rss'
    'fa-bold'                        = 'ti-bold'
    'fa-bolt'                        = 'ti-bolt'
    'fa-bomb'                        = 'ti-bomb'
    'fa-bone'                        = 'ti-bone'
    'fa-bong'                        = 'ti-bong'
    'fa-book'                        = 'ti-book'
    'fa-book-open'                   = 'ti-book'
    'fa-book-reader'                 = 'ti-book'
    'fa-bookmark'                    = 'ti-bookmark'
    'fa-border-all'                  = 'ti-border-all'
    'fa-border-none'                 = 'ti-border-none'
    'fa-border-style'                = 'ti-border-style'
    'fa-bow-arrow'                   = 'ti-bow'
    'fa-bowling-ball'                = 'ti-ball-bowling'
    'fa-box'                         = 'ti-box'
    'fa-box-check'                   = 'ti-package'
    'fa-box-full'                    = 'ti-package'
    'fa-box-open'                    = 'ti-package-import'
    'fa-box-usd'                     = 'ti-receipt-dollar'
    'fa-boxes'                       = 'ti-packages'
    'fa-boxing-glove'                = 'ti-hand-grab'
    'fa-braille'                     = 'ti-braille'
    'fa-brain'                       = 'ti-brain'
    'fa-bread-slice'                 = 'ti-bread'
    'fa-briefcase'                   = 'ti-briefcase'
    'fa-briefcase-medical'           = 'ti-first-aid-kit'
    'fa-broadcast-tower'             = 'ti-building-broadcast-tower'
    'fa-browser'                     = 'ti-browser'
    'fa-brush'                       = 'ti-brush'
    'fa-bug'                         = 'ti-bug'
    'fa-building'                    = 'ti-building'
    'fa-building-o'                  = 'ti-building'
    'fa-bullhorn'                    = 'ti-speakerphone'
    'fa-bullseye'                    = 'ti-target'
    'fa-burn'                        = 'ti-flame'
    'fa-bus'                         = 'ti-bus'
    'fa-bus-alt'                     = 'ti-bus'
    'fa-business-time'               = 'ti-timezone'
    'fa-calculator'                  = 'ti-calculator'
    'fa-calendar'                    = 'ti-calendar'
    'fa-calendar-alt'                = 'ti-calendar-month'
    'fa-calendar-check'              = 'ti-calendar-check'
    'fa-calendar-check-o'            = 'ti-calendar-check'
    'fa-calendar-day'                = 'ti-calendar-event'
    'fa-calendar-exclamation'        = 'ti-calendar-exclamation'
    'fa-calendar-minus'              = 'ti-calendar-minus'
    'fa-calendar-minus-o'            = 'ti-calendar-minus'
    'fa-calendar-o'                  = 'ti-calendar'
    'fa-calendar-plus'               = 'ti-calendar-plus'
    'fa-calendar-plus-o'             = 'ti-calendar-plus'
    'fa-calendar-star'               = 'ti-calendar-star'
    'fa-calendar-times'              = 'ti-calendar-x'
    'fa-calendar-times-o'            = 'ti-calendar-x'
    'fa-calendar-week'               = 'ti-calendar-week'
    'fa-camera'                      = 'ti-camera'
    'fa-camera-retro'                = 'ti-camera'
    'fa-campfire'                    = 'ti-campfire'
    'fa-campground'                  = 'ti-tent'
    'fa-candy-cane'                  = 'ti-cane'
    'fa-cannabis'                    = 'ti-cannabis'
    'fa-capsules'                    = 'ti-pill'
    'fa-car'                         = 'ti-car'
    'fa-car-alt'                     = 'ti-car'
    'fa-car-battery'                 = 'ti-battery-automotive'
    'fa-car-building'                = 'ti-building-cog'
    'fa-car-crash'                   = 'ti-car-crash'
    'fa-car-side'                    = 'ti-car'
    'fa-caravan'                     = 'ti-caravan'
    'fa-caret-circle-right'          = 'ti-caret-right'
    'fa-caret-down'                  = 'ti-caret-down'
    'fa-caret-left'                  = 'ti-caret-left'
    'fa-caret-right'                 = 'ti-caret-right'
    'fa-caret-square-down'           = 'ti-circle-caret-down'
    'fa-caret-square-left'           = 'ti-circle-caret-left'
    'fa-caret-square-right'          = 'ti-circle-caret-right'
    'fa-caret-square-up'             = 'ti-circle-caret-up'
    'fa-caret-up'                    = 'ti-caret-up'
    'fa-carrot'                      = 'ti-carrot'
    'fa-cars'                        = 'ti-parking-circle'
    'fa-cart-arrow-down'             = 'ti-shopping-cart-down'
    'fa-cart-plus'                   = 'ti-shopping-cart-plus'
    'fa-cash-register'               = 'ti-cash-register'
    'fa-cat'                         = 'ti-cat'
    'fa-cc'                          = 'ti-badge-cc'
    'fa-cc-stripe'                   = 'ti-brand-stripe'
    'fa-cctv'                        = 'ti-shield-lock'
    'fa-certificate'                 = 'ti-certificate'
    'fa-chair'                       = 'ti-armchair'
    'fa-chalkboard'                  = 'ti-chalkboard'
    'fa-chalkboard-teacher'          = 'ti-chalkboard-teacher'
    'fa-charging-station'            = 'ti-battery-charging'
    'fa-chart'                       = 'ti-chart-bar'
    'fa-chart-area'                  = 'ti-chart-area'
    'fa-chart-bar'                   = 'ti-chart-bar'
    'fa-chart-line'                  = 'ti-chart-line'
    'fa-chart-network'               = 'ti-chart-dots-3'
    'fa-chart-pie'                   = 'ti-chart-pie'
    'fa-check'                       = 'ti-check'
    'fa-check-circle'                = 'ti-circle-check'
    'fa-check-circle-o'              = 'ti-circle-check'
    'fa-check-double'                = 'ti-checks'
    'fa-check-square'                = 'ti-checkbox'
    'fa-check-square-o'              = 'ti-square-check'
    'fa-cheese'                      = 'ti-cheese'
    'fa-chess'                       = 'ti-chess'
    'fa-chess-bishop'                = 'ti-chess-bishop'
    'fa-chess-king'                  = 'ti-chess-king'
    'fa-chess-knight'                = 'ti-chess-knight'
    'fa-chess-pawn'                  = 'ti-chess'
    'fa-chess-queen'                 = 'ti-chess-queen'
    'fa-chess-rook'                  = 'ti-chess-rook'
    'fa-chevron-circle-down'         = 'ti-circle-chevron-down'
    'fa-chevron-circle-left'         = 'ti-circle-chevron-left'
    'fa-chevron-circle-right'        = 'ti-circle-chevron-right'
    'fa-chevron-circle-up'           = 'ti-circle-chevron-up'
    'fa-chevron-down'                = 'ti-chevron-down'
    'fa-chevron-left'                = 'ti-chevron-left'
    'fa-chevron-right'               = 'ti-chevron-right'
    'fa-chevron-up'                  = 'ti-chevron-up'
    'fa-child'                       = 'ti-user-screen'
    'fa-church'                      = 'ti-building-church'
    'fa-circle'                      = 'ti-circle'
    'fa-circle-notch'                = 'ti-circle-dashed'
    'fa-circle-o'                    = 'ti-circle'
    'fa-city'                        = 'ti-building-skyscraper'
    'fa-clipboard'                   = 'ti-clipboard'
    'fa-clipboard-check'             = 'ti-clipboard-check'
    'fa-clipboard-list'              = 'ti-clipboard-list'
    'fa-clipboard-list-check'        = 'ti-clipboard-list'
    'fa-clipboard-user'              = 'ti-clipboard-heart'
    'fa-clock'                       = 'ti-clock'
    'fa-clock-o'                     = 'ti-clock'
    'fa-clone'                       = 'ti-copy'
    'fa-closed-captioning'           = 'ti-badge-cc'
    'fa-cloud'                       = 'ti-cloud'
    'fa-cloud-download'              = 'ti-cloud-down'
    'fa-cloud-download-alt'          = 'ti-cloud-down'
    'fa-cloud-rain'                  = 'ti-cloud-rain'
    'fa-cloud-upload'                = 'ti-cloud-upload'
    'fa-cloud-upload-alt'            = 'ti-cloud-upload'
    'fa-clouds'                      = 'ti-cloud-fog'
    'fa-cocktail'                    = 'ti-glass-cocktail'
    'fa-code'                        = 'ti-code'
    'fa-code-branch'                 = 'ti-git-branch'
    'fa-code-fork'                   = 'ti-git-branch'
    'fa-coffee'                      = 'ti-coffee'
    'fa-cog'                         = 'ti-settings'
    'fa-cogs'                        = 'ti-settings-cog'
    'fa-coins'                       = 'ti-coins'
    'fa-columns'                     = 'ti-columns'
    'fa-comment'                     = 'ti-message'
    'fa-comment-alt'                 = 'ti-message'
    'fa-comment-alt-lines'           = 'ti-message'
    'fa-comment-check'               = 'ti-message-plus'
    'fa-comment-dollar'              = 'ti-message-dollar'
    'fa-comment-dots'                = 'ti-message-dots'
    'fa-comment-exclamation'         = 'ti-message-report'
    'fa-comment-lines'               = 'ti-message'
    'fa-comment-medical'             = 'ti-message-plus'
    'fa-comment-o'                   = 'ti-message'
    'fa-comment-slash'               = 'ti-message-off'
    'fa-commenting-o'                = 'ti-message-dots'
    'fa-comments'                    = 'ti-messages'
    'fa-comments-dollar'             = 'ti-receipt-dollar'
    'fa-comments-o'                  = 'ti-messages'
    'fa-compact-disc'                = 'ti-disc'
    'fa-compass'                     = 'ti-compass'
    'fa-compress'                    = 'ti-minimize'
    'fa-compress-alt'                = 'ti-arrows-diagonal-minimize-2'
    'fa-compress-arrows-alt'         = 'ti-arrows-minimize'
    'fa-computer'                    = 'ti-device-desktop'
    'fa-computer-classic'            = 'ti-device-desktop'
    'fa-concierge-bell'              = 'ti-bell'
    'fa-construction'                = 'ti-barrier-block'
    'fa-cookie'                      = 'ti-cookie'
    'fa-cookie-bite'                 = 'ti-cookie'
    'fa-copy'                        = 'ti-copy'
    'fa-copyright'                   = 'ti-copyright'
    'fa-couch'                       = 'ti-sofa'
    'fa-credit-card'                 = 'ti-credit-card'
    'fa-crop'                        = 'ti-crop'
    'fa-crop-alt'                    = 'ti-crop'
    'fa-cross'                       = 'ti-cross'
    'fa-crosshairs'                  = 'ti-viewfinder'
    'fa-crown'                       = 'ti-crown'
    'fa-crutch'                      = 'ti-crutches'
    'fa-cube'                        = 'ti-cube'
    'fa-cubes'                       = 'ti-packages'
    'fa-cut'                         = 'ti-cut'
    'fa-dashboard'                   = 'ti-dashboard'
    'fa-database'                    = 'ti-database'
    'fa-deaf'                        = 'ti-ear-off'
    'fa-debug'                       = 'ti-bug-off'
    'fa-democrat'                    = 'ti-horse'
    'fa-desktop'                     = 'ti-device-desktop'
    'fa-dharmachakra'                = 'ti-wheel'
    'fa-diamond'                     = 'ti-diamond'
    'fa-dice'                        = 'ti-dice'
    'fa-dice-five'                   = 'ti-dice-5'
    'fa-dice-four'                   = 'ti-dice-4'
    'fa-dice-one'                    = 'ti-dice-1'
    'fa-dice-six'                    = 'ti-dice-6'
    'fa-dice-three'                  = 'ti-dice-3'
    'fa-dice-two'                    = 'ti-dice-2'
    'fa-digital-tachograph'          = 'ti-radio'
    'fa-directions'                  = 'ti-directions'
    'fa-disease'                     = 'ti-virus'
    'fa-divide'                      = 'ti-divide'
    'fa-dizzy'                       = 'ti-mood-sad-dizzy'
    'fa-dna'                         = 'ti-dna'
    'fa-do-not-enter'                = 'ti-ban'
    'fa-dog'                         = 'ti-dog'
    'fa-dollar'                      = 'ti-currency-dollar'
    'fa-dollar-sign'                 = 'ti-currency-dollar'
    'fa-donate'                      = 'ti-coin'
    'fa-door-closed'                 = 'ti-door'
    'fa-door-open'                   = 'ti-door-enter'
    'fa-dot-circle'                  = 'ti-circle-dot'
    'fa-download'                    = 'ti-download'
    'fa-drafting-compass'            = 'ti-geometry'
    'fa-draw-polygon'                = 'ti-polygon'
    'fa-drumstick-bite'              = 'ti-meat'
    'fa-dumbbell'                    = 'ti-barbell'
    'fa-dumpster'                    = 'ti-trash'
    'fa-dungeon'                     = 'ti-prison'
    'fa-edit'                        = 'ti-edit'
    'fa-egg'                         = 'ti-egg'
    'fa-eject'                       = 'ti-player-eject'
    'fa-ellipsis-h'                  = 'ti-dots'
    'fa-ellipsis-v'                  = 'ti-dots-vertical'
    'fa-email'                       = 'ti-mail'
    'fa-envelope'                    = 'ti-mail'
    'fa-envelope-o'                  = 'ti-mail'
    'fa-envelope-open'               = 'ti-mail-opened'
    'fa-envelope-open-text'          = 'ti-mail-opened'
    'fa-envelope-square'             = 'ti-inbox'
    'fa-equals'                      = 'ti-equal'
    'fa-eraser'                      = 'ti-eraser'
    'fa-euro-sign'                   = 'ti-currency-euro'
    'fa-exchange'                    = 'ti-switch-3'
    'fa-exchange-alt'                = 'ti-arrows-right-left'
    'fa-exclamation'                 = 'ti-exclamation-mark'
    'fa-exclamation-circle'          = 'ti-exclamation-circle'
    'fa-exclamation-triangle'        = 'ti-alert-triangle'
    'fa-expand'                      = 'ti-maximize'
    'fa-expand-alt'                  = 'ti-arrows-diagonal'
    'fa-expand-arrows-alt'           = 'ti-arrows-maximize'
    'fa-external-link'               = 'ti-external-link'
    'fa-external-link-alt'           = 'ti-external-link'
    'fa-external-link-square-alt'    = 'ti-external-link'
    'fa-eye'                         = 'ti-eye'
    'fa-eye-dropper'                 = 'ti-color-swatch'
    'fa-eye-slash'                   = 'ti-eye-off'
    'fa-fan'                         = 'ti-car-fan'
    'fa-fast-backward'               = 'ti-player-skip-back'
    'fa-fast-forward'                = 'ti-player-skip-forward'
    'fa-faucet'                      = 'ti-droplets'
    'fa-fax'                         = 'ti-device-landline-phone'
    'fa-feather'                     = 'ti-feather'
    'fa-female'                      = 'ti-woman'
    'fa-fighter-jet'                 = 'ti-plane'
    'fa-file'                        = 'ti-file'
    'fa-file-alt'                    = 'ti-file'
    'fa-file-archive'                = 'ti-file-zip'
    'fa-file-audio'                  = 'ti-file-music'
    'fa-file-chart-line'             = 'ti-file-analytics'
    'fa-file-chart-pie'              = 'ti-file-chart'
    'fa-file-check'                  = 'ti-file-check'
    'fa-file-code'                   = 'ti-file-code'
    'fa-file-code-o'                 = 'ti-file-code'
    'fa-file-contract'               = 'ti-file-dollar'
    'fa-file-csv'                    = 'ti-file-spreadsheet'
    'fa-file-download'               = 'ti-file-download'
    'fa-file-excel'                  = 'ti-file-excel'
    'fa-file-exclamation'            = 'ti-file-alert'
    'fa-file-export'                 = 'ti-file-export'
    'fa-file-image'                  = 'ti-file-pencil'
    'fa-file-import'                 = 'ti-file-import'
    'fa-file-invoice'                = 'ti-file-invoice'
    'fa-file-invoice-dollar'         = 'ti-file-dollar'
    'fa-file-medical'                = 'ti-file-plus'
    'fa-file-medical-alt'            = 'ti-heart-rate-monitor'
    'fa-file-o'                      = 'ti-file'
    'fa-file-pdf'                    = 'ti-file-description'
    'fa-file-pdf-o'                  = 'ti-file-description'
    'fa-file-powerpoint'             = 'ti-file-power'
    'fa-file-prescription'           = 'ti-file-plus'
    'fa-file-search'                 = 'ti-file-search'
    'fa-file-signature'              = 'ti-file-invoice'
    'fa-file-text'                   = 'ti-file-type-txt'
    'fa-file-text-o'                 = 'ti-file-type-txt'
    'fa-file-upload'                 = 'ti-file-upload'
    'fa-file-user'                   = 'ti-user-square'
    'fa-file-video'                  = 'ti-video'
    'fa-file-word'                   = 'ti-file-word'
    'fa-files'                       = 'ti-files'
    'fa-files-o'                     = 'ti-files'
    'fa-fill'                        = 'ti-bucket-droplet'
    'fa-fill-drip'                   = 'ti-bucket-droplet'
    'fa-film'                        = 'ti-movie'
    'fa-filter'                      = 'ti-filter'
    'fa-fingerprint'                 = 'ti-fingerprint'
    'fa-fire'                        = 'ti-flame'
    'fa-fire-alt'                    = 'ti-flame'
    'fa-fire-extinguisher'           = 'ti-fire-extinguisher'
    'fa-first-aid'                   = 'ti-first-aid-kit'
    'fa-fish'                        = 'ti-fish'
    'fa-fist-raised'                 = 'ti-hand-grab'
    'fa-flag'                        = 'ti-flag'
    'fa-flag-checkered'              = 'ti-flag-2'
    'fa-flag-o'                      = 'ti-flag'
    'fa-flag-usa'                    = 'ti-flag'
    'fa-flask'                       = 'ti-flask'
    'fa-flip-horizontal'             = 'ti-flip-horizontal'
    'fa-floppy-o'                    = 'ti-device-floppy'
    'fa-flower-daffodil'             = 'ti-macro'
    'fa-flower-tulip'                = 'ti-macro'
    'fa-flushed'                     = 'ti-mood-silence'
    'fa-folder'                      = 'ti-folder'
    'fa-folder-minus'                = 'ti-folder-minus'
    'fa-folder-open'                 = 'ti-folder-open'
    'fa-folder-plus'                 = 'ti-folder-plus'
    'fa-font'                        = 'ti-typography'
    'fa-font-awesome-logo-full'      = 'ti-flag'
    'fa-football-ball'               = 'ti-ball-american-football'
    'fa-forward'                     = 'ti-player-track-next'
    'fa-frown'                       = 'ti-mood-sad'
    'fa-frown-open'                  = 'ti-mood-sad'
    'fa-funnel-dollar'               = 'ti-filter-dollar'
    'fa-futbol'                      = 'ti-ball-football'
    'fa-game-board'                  = 'ti-tic-tac'
    'fa-gamepad'                     = 'ti-device-gamepad'
    'fa-gas-pump'                    = 'ti-gas-station'
    'fa-gavel'                       = 'ti-gavel'
    'fa-gear'                        = 'ti-settings'
    'fa-gears'                       = 'ti-settings-cog'
    'fa-gem'                         = 'ti-diamond'
    'fa-genderless'                  = 'ti-gender-agender'
    'fa-ghost'                       = 'ti-ghost'
    'fa-gift'                        = 'ti-gift'
    'fa-glass-martini'               = 'ti-glass-cocktail'
    'fa-glass-martini-alt'           = 'ti-glass-cocktail'
    'fa-glass-whiskey'               = 'ti-glass-gin'
    'fa-glasses'                     = 'ti-eyeglass'
    'fa-globe'                       = 'ti-globe'
    'fa-globe-africa'                = 'ti-globe'
    'fa-globe-americas'              = 'ti-globe'
    'fa-globe-asia'                  = 'ti-globe'
    'fa-globe-europe'                = 'ti-globe'
    'fa-globe-stand'                 = 'ti-globe'
    'fa-golf-ball'                   = 'ti-golf'
    'fa-google-pay'                  = 'ti-brand-google'
    'fa-gopuram'                     = 'ti-building-pavilion'
    'fa-graduation-cap'              = 'ti-school'
    'fa-greater-than'                = 'ti-math-greater'
    'fa-greater-than-equal'          = 'ti-math-equal-greater'
    'fa-grimace'                     = 'ti-mood-sick'
    'fa-grin-alt'                    = 'ti-mood-happy'
    'fa-grin-squint-tears'           = 'ti-mood-xd'
    'fa-grin-tongue'                 = 'ti-mood-tongue'
    'fa-grin-tongue-wink'            = 'ti-mood-tongue-wink'
    'fa-grin-wink'                   = 'ti-mood-wink'
    'fa-grip-horizontal'             = 'ti-grip-horizontal'
    'fa-grip-lines'                  = 'ti-equal'
    'fa-grip-lines-vertical'         = 'ti-tallymark-2'
    'fa-grip-vertical'               = 'ti-grip-vertical'
    'fa-group'                       = 'ti-users'
    'fa-h-square'                    = 'ti-hospital'
    'fa-hamburger'                   = 'ti-burger'
    'fa-hammer'                      = 'ti-hammer'
    'fa-hand-holding'                = 'ti-empathize'
    'fa-hand-holding-heart'          = 'ti-heart-handshake'
    'fa-hand-holding-usd'            = 'ti-moneybag-heart'
    'fa-hand-middle-finger'          = 'ti-hand-middle-finger'
    'fa-hand-paper'                  = 'ti-hand-stop'
    'fa-hand-paper-o'                = 'ti-hand-stop'
    'fa-hand-peace'                  = 'ti-hand-two-fingers'
    'fa-hand-point-up'               = 'ti-hand-finger'
    'fa-hand-pointer'                = 'ti-hand-finger'
    'fa-hand-rock'                   = 'ti-hand-grab'
    'fa-hands-heart'                 = 'ti-heart-handshake'
    'fa-hands-helping'               = 'ti-heart-handshake'
    'fa-hands-wash'                  = 'ti-wash-hand'
    'fa-handshake'                   = 'ti-heart-handshake'
    'fa-handshake-alt'               = 'ti-user-heart'
    'fa-handshake-o'                 = 'ti-user-heart'
    'fa-hanukiah'                    = 'ti-menorah'
    'fa-hard-hat'                    = 'ti-helmet'
    'fa-hashtag'                     = 'ti-hash'
    'fa-hdd-o'                       = 'ti-server-2'
    'fa-heading'                     = 'ti-heading'
    'fa-headphones'                  = 'ti-headphones'
    'fa-headphones-alt'              = 'ti-headphones'
    'fa-headset'                     = 'ti-headset'
    'fa-heart'                       = 'ti-heart'
    'fa-heart-broken'                = 'ti-heart-broken'
    'fa-heart-o'                     = 'ti-heart'
    'fa-heart-square'                = 'ti-hearts'
    'fa-heartbeat'                   = 'ti-heartbeat'
    'fa-helicopter'                  = 'ti-helicopter'
    'fa-highlighter'                 = 'ti-highlight'
    'fa-hiking'                      = 'ti-trekking'
    'fa-history'                     = 'ti-history'
    'fa-home'                        = 'ti-home'
    'fa-horse'                       = 'ti-horse'
    'fa-hospital'                    = 'ti-hospital'
    'fa-hospital-alt'                = 'ti-building-hospital'
    'fa-hospital-o'                  = 'ti-building-hospital'
    'fa-hospital-symbol'             = 'ti-hospital-circle'
    'fa-hotel'                       = 'ti-building'
    'fa-hourglass'                   = 'ti-hourglass'
    'fa-hourglass-end'               = 'ti-hourglass-low'
    'fa-hourglass-half'              = 'ti-hourglass'
    'fa-hourglass-start'             = 'ti-hourglass-high'
    'fa-hryvnia'                     = 'ti-currency-hryvnia'
    'fa-i-cursor'                    = 'ti-cursor-text'
    'fa-ice-cream'                   = 'ti-ice-cream-2'
    'fa-icons'                       = 'ti-icons'
    'fa-id-badge'                    = 'ti-id-badge'
    'fa-id-card'                     = 'ti-id'
    'fa-id-card-alt'                 = 'ti-id-badge-2'
    'fa-image'                       = 'ti-photo'
    'fa-images'                      = 'ti-library-photo'
    'fa-inbox'                       = 'ti-inbox'
    'fa-inbox-out'                   = 'ti-mailbox'
    'fa-indent'                      = 'ti-indent-increase'
    'fa-industry'                    = 'ti-building-factory-2'
    'fa-infinity'                    = 'ti-infinity'
    'fa-info'                        = 'ti-info-small'
    'fa-info-circle'                 = 'ti-info-circle'
    'fa-italic'                      = 'ti-italic'
    'fa-joint'                       = 'ti-smoking'
    'fa-kaaba'                       = 'ti-cube'
    'fa-key'                         = 'ti-key'
    'fa-keyboard'                    = 'ti-keyboard'
    'fa-landmark'                    = 'ti-building-arch'
    'fa-language'                    = 'ti-language'
    'fa-laptop'                      = 'ti-device-laptop'
    'fa-laptop-code'                 = 'ti-device-desktop-code'
    'fa-laugh-beam'                  = 'ti-mood-happy'
    'fa-layer-group'                 = 'ti-stack'
    'fa-leaf'                        = 'ti-leaf'
    'fa-lemon'                       = 'ti-lemon'
    'fa-less-than'                   = 'ti-math-lower'
    'fa-less-than-equal'             = 'ti-math-equal-lower'
    'fa-level-down-alt'              = 'ti-arrow-narrow-down'
    'fa-level-up-alt'                = 'ti-arrow-narrow-up'
    'fa-li'                          = 'ti-list'
    'fa-life-ring'                   = 'ti-lifebuoy'
    'fa-lightbulb'                   = 'ti-bulb'
    'fa-lightbulb-exclamation'       = 'ti-message-2-exclamation'
    'fa-lightbulb-o'                 = 'ti-bulb'
    'fa-lightbulb-on'                = 'ti-bulb'
    'fa-line-chart'                  = 'ti-chart-line'
    'fa-link'                        = 'ti-link'
    'fa-lira-sign'                   = 'ti-currency-lira'
    'fa-list'                        = 'ti-list'
    'fa-list-alt'                    = 'ti-list-details'
    'fa-list-ol'                     = 'ti-list-numbers'
    'fa-list-ul'                     = 'ti-list'
    'fa-location-arrow'              = 'ti-location'
    'fa-lock'                        = 'ti-lock'
    'fa-lock-open'                   = 'ti-lock-open'
    'fa-long-arrow-alt-down'         = 'ti-arrow-narrow-down'
    'fa-long-arrow-alt-left'         = 'ti-arrow-narrow-left'
    'fa-long-arrow-alt-right'        = 'ti-arrow-narrow-right'
    'fa-long-arrow-alt-up'           = 'ti-arrow-narrow-up'
    'fa-long-arrow-right'            = 'ti-arrow-narrow-right'
    'fa-low-vision'                  = 'ti-eye-off'
    'fa-luggage-cart'                = 'ti-luggage'
    'fa-lungs'                       = 'ti-lungs'
    'fa-lungs-virus'                 = 'ti-lungs-off'
    'fa-magic'                       = 'ti-wand'
    'fa-magnet'                      = 'ti-magnet'
    'fa-male'                        = 'ti-man'
    'fa-map'                         = 'ti-map'
    'fa-map-marked-alt'              = 'ti-map-2'
    'fa-map-marker'                  = 'ti-map-pin'
    'fa-map-marker-alt'              = 'ti-map-pin'
    'fa-map-pin'                     = 'ti-map-pin'
    'fa-map-signs'                   = 'ti-directions'
    'fa-marker'                      = 'ti-writing'
    'fa-mars'                        = 'ti-mars'
    'fa-mars-stroke'                 = 'ti-gender-androgyne'
    'fa-mask'                        = 'ti-mask'
    'fa-medal'                       = 'ti-medal'
    'fa-medkit'                      = 'ti-first-aid-kit'
    'fa-meh'                         = 'ti-mood-empty'
    'fa-meh-blank'                   = 'ti-mood-neutral'
    'fa-meh-rolling-eyes'            = 'ti-mood-look-up'
    'fa-memory'                      = 'ti-cpu'
    'fa-menorah'                     = 'ti-menorah'
    'fa-mercury'                     = 'ti-gender-hermaphrodite'
    'fa-message'                     = 'ti-message'
    'fa-meteor'                      = 'ti-meteor'
    'fa-microchip'                   = 'ti-cpu-2'
    'fa-microphone'                  = 'ti-microphone-2'
    'fa-microphone-alt'              = 'ti-microphone'
    'fa-microphone-alt-slash'        = 'ti-microphone-off'
    'fa-microphone-slash'            = 'ti-microphone-2-off'
    'fa-microscope'                  = 'ti-microscope'
    'fa-minus'                       = 'ti-minus'
    'fa-minus-circle'                = 'ti-circle-minus'
    'fa-minus-square'                = 'ti-square-rounded-minus'
    'fa-mobile'                      = 'ti-device-mobile'
    'fa-mobile-alt'                  = 'ti-device-mobile'
    'fa-money'                       = 'ti-cash-banknote'
    'fa-money-bill'                  = 'ti-cash'
    'fa-money-bill-alt'              = 'ti-cash-banknote'
    'fa-money-bill-transfer'         = 'ti-transfer'
    'fa-money-check'                 = 'ti-cash-banknote'
    'fa-money-check-edit-alt'        = 'ti-receipt-dollar'
    'fa-monument'                    = 'ti-building-monument'
    'fa-moon'                        = 'ti-moon'
    'fa-mortar-pestle'               = 'ti-bowl-spoon'
    'fa-mosque'                      = 'ti-building-mosque'
    'fa-motorcycle'                  = 'ti-motorbike'
    'fa-mountain'                    = 'ti-mountain'
    'fa-mouse'                       = 'ti-mouse'
    'fa-mouse-pointer'               = 'ti-pointer'
    'fa-mug-hot'                     = 'ti-coffee'
    'fa-music'                       = 'ti-music'
    'fa-music-alt'                   = 'ti-music'
    'fa-music-note'                  = 'ti-file-music'
    'fa-network-wired'               = 'ti-schema'
    'fa-neuter'                      = 'ti-gender-neutrois'
    'fa-newspaper'                   = 'ti-news'
    'fa-not-equal'                   = 'ti-equal-not'
    'fa-notes-medical'               = 'ti-clipboard-plus'
    'fa-object-group'                = 'ti-squares'
    'fa-object-ungroup'              = 'ti-squares'
    'fa-oil-can'                     = 'ti-gas-station'
    'fa-om'                          = 'ti-om'
    'fa-openid'                      = 'ti-cloud-lock'
    'fa-outdent'                     = 'ti-indent-decrease'
    'fa-paint'                       = 'ti-paint'
    'fa-paint-brush'                 = 'ti-brush'
    'fa-palette'                     = 'ti-palette'
    'fa-paper-plane'                 = 'ti-send'
    'fa-paper-plane-o'               = 'ti-send'
    'fa-paperclip'                   = 'ti-paperclip'
    'fa-parachute-box'               = 'ti-parachute'
    'fa-paragraph'                   = 'ti-pilcrow'
    'fa-parking'                     = 'ti-parking'
    'fa-passport'                    = 'ti-e-passport'
    'fa-paste'                       = 'ti-clipboard-text'
    'fa-pause'                       = 'ti-player-pause'
    'fa-paw'                         = 'ti-paw'
    'fa-peace'                       = 'ti-peace'
    'fa-pen'                         = 'ti-pencil'
    'fa-pen-alt'                     = 'ti-ballpen'
    'fa-pen-fancy'                   = 'ti-writing-sign'
    'fa-pencil'                      = 'ti-pencil'
    'fa-pencil-alt'                  = 'ti-pencil'
    'fa-pencil-ruler'                = 'ti-edit'
    'fa-people-arrows'               = 'ti-friends'
    'fa-people-carry'                = 'ti-package-export'
    'fa-pepper-hot'                  = 'ti-pepper'
    'fa-percentage'                  = 'ti-percentage'
    'fa-person-dolly'                = 'ti-trolley'
    'fa-phone'                       = 'ti-phone'
    'fa-phone-alt'                   = 'ti-phone'
    'fa-phone-slash'                 = 'ti-phone-off'
    'fa-phone-square'                = 'ti-phone'
    'fa-phone-volume'                = 'ti-phone-call'
    'fa-photo-video'                 = 'ti-photo-video'
    'fa-picture-o'                   = 'ti-photo-scan'
    'fa-pie-chart'                   = 'ti-chart-pie'
    'fa-pills'                       = 'ti-pills'
    'fa-pizza-slice'                 = 'ti-pizza'
    'fa-plane'                       = 'ti-plane'
    'fa-plane-arrival'               = 'ti-plane-arrival'
    'fa-plane-departure'             = 'ti-plane-departure'
    'fa-plane-slash'                 = 'ti-plane-off'
    'fa-play'                        = 'ti-player-play'
    'fa-play-circle'                 = 'ti-player-play'
    'fa-play-circle-o'               = 'ti-player-play'
    'fa-plug'                        = 'ti-plug'
    'fa-plus'                        = 'ti-plus'
    'fa-plus-circle'                 = 'ti-circle-plus'
    'fa-plus-square'                 = 'ti-square-plus'
    'fa-plus-square-o'               = 'ti-square-plus'
    'fa-podcast'                     = 'ti-brand-apple-podcast'
    'fa-poll'                        = 'ti-chart-bar'
    'fa-poll-h'                      = 'ti-notes'
    'fa-poll-people'                 = 'ti-list-details'
    'fa-poo'                         = 'ti-poo'
    'fa-portrait'                    = 'ti-user'
    'fa-pound-sign'                  = 'ti-currency-pound'
    'fa-power-off'                   = 'ti-power'
    'fa-pray'                        = 'ti-pray'
    'fa-praying-hands'               = 'ti-pray'
    'fa-prescription'                = 'ti-prescription'
    'fa-prescription-bottle'         = 'ti-medicine-syrup'
    'fa-prescription-bottle-alt'     = 'ti-medicine-syrup'
    'fa-print'                       = 'ti-printer'
    'fa-project-diagram'             = 'ti-chart-dots-3'
    'fa-pump-medical'                = 'ti-medicine-syrup'
    'fa-puzzle-piece'                = 'ti-puzzle'
    'fa-qrcode'                      = 'ti-qrcode'
    'fa-question'                    = 'ti-question-mark'
    'fa-question-circle'             = 'ti-zoom-question'
    'fa-quote-left'                  = 'ti-quote'
    'fa-quote-right'                 = 'ti-quote'
    'fa-racquet'                     = 'ti-ball-tennis'
    'fa-radiation'                   = 'ti-radioactive'
    'fa-rainbow'                     = 'ti-rainbow'
    'fa-ramp-loading'                = 'ti-compass'
    'fa-random'                      = 'ti-arrows-shuffle'
    'fa-rating-off'                  = 'ti-star'
    'fa-rating-on'                   = 'ti-star-filled'
    'fa-rating-selected'             = 'ti-star-filled'
    'fa-rating-unselected'           = 'ti-star'
    'fa-receipt'                     = 'ti-receipt'
    'fa-record-vinyl'                = 'ti-vinyl'
    'fa-recycle'                     = 'ti-recycle'
    'fa-redo'                        = 'ti-arrow-forward-up'
    'fa-refresh'                     = 'ti-refresh'
    'fa-registered'                  = 'ti-registered'
    'fa-remove-format'               = 'ti-clear-formatting'
    'fa-repeat'                      = 'ti-repeat'
    'fa-reply'                       = 'ti-arrow-back-up'
    'fa-reply-all'                   = 'ti-arrow-back-up-double'
    'fa-report'                      = 'ti-report'
    'fa-retweet'                     = 'ti-repeat'
    'fa-ribbon'                      = 'ti-ribbon-health'
    'fa-road'                        = 'ti-road'
    'fa-robot'                       = 'ti-robot'
    'fa-rocket'                      = 'ti-rocket'
    'fa-rocket-launch'               = 'ti-rocket'
    'fa-route'                       = 'ti-route'
    'fa-rss'                         = 'ti-rss'
    'fa-rss-square'                  = 'ti-file-rss'
    'fa-ruble-sign'                  = 'ti-currency-rubel'
    'fa-ruler'                       = 'ti-ruler'
    'fa-ruler-combined'              = 'ti-ruler'
    'fa-ruler-horizontal'            = 'ti-ruler-3'
    'fa-ruler-triangle'              = 'ti-ruler'
    'fa-ruler-vertical'              = 'ti-ruler-2'
    'fa-running'                     = 'ti-run'
    'fa-rupee-sign'                  = 'ti-currency-rupee'
    'fa-sad-tear'                    = 'ti-mood-cry'
    'fa-satellite'                   = 'ti-satellite'
    'fa-save'                        = 'ti-device-floppy'
    'fa-school'                      = 'ti-school'
    'fa-scroll'                      = 'ti-contract'
    'fa-scroll-old'                  = 'ti-file-time'
    'fa-sd-card'                     = 'ti-device-sd-card'
    'fa-search'                      = 'ti-search'
    'fa-search-dollar'               = 'ti-zoom-money'
    'fa-search-location'             = 'ti-map-search'
    'fa-search-minus'                = 'ti-zoom-out'
    'fa-search-plus'                 = 'ti-zoom-in'
    'fa-searchengin'                 = 'ti-input-search'
    'fa-seedling'                    = 'ti-seedling'
    'fa-server'                      = 'ti-server'
    'fa-shapes'                      = 'ti-icons'
    'fa-share'                       = 'ti-share'
    'fa-share-alt'                   = 'ti-share'
    'fa-share-alt-square'            = 'ti-share'
    'fa-share-square'                = 'ti-share'
    'fa-shekel-sign'                 = 'ti-currency-shekel'
    'fa-shield'                      = 'ti-shield-half'
    'fa-shield-alt'                  = 'ti-shield-half'
    'fa-shield-check'                = 'ti-shield-check'
    'fa-shield-cross'                = 'ti-cross'
    'fa-ship'                        = 'ti-ship'
    'fa-shipping-fast'               = 'ti-truck-delivery'
    'fa-shopping-bag'                = 'ti-shopping-bag'
    'fa-shopping-basket'             = 'ti-basket'
    'fa-shopping-cart'               = 'ti-shopping-cart'
    'fa-sign'                        = 'ti-sign-right'
    'fa-sign-in'                     = 'ti-package-import'
    'fa-signal'                      = 'ti-antenna-bars-5'
    'fa-signature'                   = 'ti-signature'
    'fa-sim-card'                    = 'ti-device-sim'
    'fa-sitemap'                     = 'ti-sitemap'
    'fa-skating'                     = 'ti-ice-skating'
    'fa-skull'                       = 'ti-skull'
    'fa-slack'                       = 'ti-brand-slack'
    'fa-slash'                       = 'ti-slash'
    'fa-sleigh'                      = 'ti-sleigh'
    'fa-sliders'                     = 'ti-adjustments'
    'fa-sliders-h'                   = 'ti-adjustments-horizontal'
    'fa-smile'                       = 'ti-mood-smile'
    'fa-smile-beam'                  = 'ti-mood-smile-beam'
    'fa-smile-o'                     = 'ti-mood-smile'
    'fa-smile-plus'                  = 'ti-mood-plus'
    'fa-smile-wink'                  = 'ti-mood-wink'
    'fa-smog'                        = 'ti-cloud-fog'
    'fa-smoking'                     = 'ti-smoking'
    'fa-smoking-ban'                 = 'ti-smoking-no'
    'fa-sms'                         = 'ti-device-mobile-message'
    'fa-snowboarding'                = 'ti-snowboarding'
    'fa-snowflake'                   = 'ti-snowflake'
    'fa-snowman'                     = 'ti-snowman'
    'fa-socks'                       = 'ti-sock'
    'fa-solar-panel'                 = 'ti-solar-panel'
    'fa-solar-system'                = 'ti-api'
    'fa-sort'                        = 'ti-caret-up-down'
    'fa-sort-alpha-down'             = 'ti-sort-ascending-letters'
    'fa-sort-alpha-down-alt'         = 'ti-sort-descending-letters'
    'fa-sort-amount-down'            = 'ti-sort-descending'
    'fa-sort-amount-up-alt'          = 'ti-sort-ascending'
    'fa-sort-numeric-down'           = 'ti-sort-ascending-numbers'
    'fa-sort-numeric-down-alt'       = 'ti-sort-descending-numbers'
    'fa-sort-up'                     = 'ti-caret-up'
    'fa-spa'                         = 'ti-flower'
    'fa-space-shuttle'               = 'ti-rocket'
    'fa-spade'                       = 'ti-spade'
    'fa-sparkles'                    = 'ti-sparkles'
    'fa-spell-check'                 = 'ti-text-spellcheck'
    'fa-spider'                      = 'ti-spider'
    'fa-spinner'                     = 'ti-rotate-2'
    'fa-spray-can'                   = 'ti-spray'
    'fa-square'                      = 'ti-square'
    'fa-square-full'                 = 'ti-square'
    'fa-square-o'                    = 'ti-square'
    'fa-square-root-alt'             = 'ti-square-root-2'
    'fa-stamp'                       = 'ti-rubber-stamp'
    'fa-star'                        = 'ti-star'
    'fa-star-half'                   = 'ti-star-half'
    'fa-star-half-alt'               = 'ti-star-half'
    'fa-star-o'                      = 'ti-star'
    'fa-star-of-david'               = 'ti-jewish-star'
    'fa-star-of-life'                = 'ti-asterisk'
    'fa-stars'                       = 'ti-stars'
    'fa-stats'                       = 'ti-chart-dots'
    'fa-step-backward'               = 'ti-player-skip-back'
    'fa-step-forward'                = 'ti-player-skip-forward'
    'fa-stethoscope'                 = 'ti-stethoscope'
    'fa-sticky-note'                 = 'ti-sticker-2'
    'fa-sticky-note-o'               = 'ti-note'
    'fa-stop'                        = 'ti-player-stop'
    'fa-stopwatch'                   = 'ti-alarm'
    'fa-store'                       = 'ti-building-store'
    'fa-store-slash'                 = 'ti-building-off'
    'fa-strikethrough'               = 'ti-strikethrough'
    'fa-subscript'                   = 'ti-subscript'
    'fa-subway'                      = 'ti-train'
    'fa-suitcase'                    = 'ti-briefcase-2'
    'fa-suitcase-rolling'            = 'ti-luggage'
    'fa-sun'                         = 'ti-sun'
    'fa-superscript'                 = 'ti-superscript'
    'fa-surprise'                    = 'ti-mood-surprised'
    'fa-swatchbook'                  = 'ti-color-swatch'
    'fa-swimmer'                     = 'ti-swimming'
    'fa-swimming-pool'               = 'ti-pool'
    'fa-sync'                        = 'ti-refresh'
    'fa-sync-alt'                    = 'ti-refresh'
    'fa-syringe'                     = 'ti-vaccine'
    'fa-table'                       = 'ti-table'
    'fa-table-tennis'                = 'ti-ping-pong'
    'fa-tablet'                      = 'ti-device-ipad'
    'fa-tablet-alt'                  = 'ti-device-ipad'
    'fa-tablets'                     = 'ti-pills'
    'fa-tachometer'                  = 'ti-brand-speedtest'
    'fa-tachometer-alt'              = 'ti-brand-speedtest'
    'fa-tachometer-fast'             = 'ti-dashboard'
    'fa-taco'                        = 'ti-burger'
    'fa-tag'                         = 'ti-tag'
    'fa-tags'                        = 'ti-tags'
    'fa-tasks'                       = 'ti-list-check'
    'fa-temperature-high'            = 'ti-temperature-sun'
    'fa-temperature-low'             = 'ti-temperature-snow'
    'fa-tenge'                       = 'ti-currency-tenge'
    'fa-terminal'                    = 'ti-terminal'
    'fa-text-height'                 = 'ti-text-size'
    'fa-text-width'                  = 'ti-ruler-measure'
    'fa-th'                          = 'ti-grid-dots'
    'fa-th-large'                    = 'ti-border-all'
    'fa-th-list'                     = 'ti-table'
    'fa-theater-masks'               = 'ti-masks-theater'
    'fa-thermometer'                 = 'ti-thermometer'
    'fa-thermometer-empty'           = 'ti-temperature-off'
    'fa-thermometer-half'            = 'ti-temperature'
    'fa-thumbs-down'                 = 'ti-thumb-down'
    'fa-thumbs-up'                   = 'ti-thumb-up'
    'fa-thumbtack'                   = 'ti-pinned'
    'fa-ticket-alt'                  = 'ti-ticket'
    'fa-times'                       = 'ti-x'
    'fa-times-circle'                = 'ti-circle-x'
    'fa-tint'                        = 'ti-droplet'
    'fa-tint-slash'                  = 'ti-droplet-off'
    'fa-tired'                       = 'ti-mood-wrrr'
    'fa-toggle-off'                  = 'ti-toggle-left'
    'fa-toggle-on'                   = 'ti-toggle-right'
    'fa-toilet'                      = 'ti-toilet-paper'
    'fa-toilet-paper'                = 'ti-toilet-paper'
    'fa-toilet-paper-slash'          = 'ti-toilet-paper-off'
    'fa-tombstone'                   = 'ti-grave-2'
    'fa-toolbox'                     = 'ti-tool'
    'fa-tools'                       = 'ti-tools'
    'fa-tooth'                       = 'ti-dental'
    'fa-torii-gate'                  = 'ti-torii'
    'fa-tractor'                     = 'ti-tractor'
    'fa-trademark'                   = 'ti-trademark'
    'fa-traffic-light'               = 'ti-traffic-lights'
    'fa-trailer'                     = 'ti-caravan'
    'fa-train'                       = 'ti-train'
    'fa-tram'                        = 'ti-aerial-lift'
    'fa-transgender'                 = 'ti-gender-bigender'
    'fa-transgender-alt'             = 'ti-gender-transgender'
    'fa-trash'                       = 'ti-trash'
    'fa-trash-alt'                   = 'ti-trash'
    'fa-tree'                        = 'ti-tree'
    'fa-tree-alt'                    = 'ti-tree'
    'fa-tree-christmas'              = 'ti-christmas-tree'
    'fa-trophy'                      = 'ti-trophy'
    'fa-truck'                       = 'ti-truck'
    'fa-truck-loading'               = 'ti-truck-loading'
    'fa-truck-moving'                = 'ti-truck'
    'fa-tshirt'                      = 'ti-shirt'
    'fa-tv'                          = 'ti-device-tv'
    'fa-umbrella'                    = 'ti-umbrella'
    'fa-umbrella-beach'              = 'ti-beach'
    'fa-underline'                   = 'ti-underline'
    'fa-undo'                        = 'ti-arrow-back-up'
    'fa-undo-alt'                    = 'ti-arrow-back-up'
    'fa-universal-access'            = 'ti-accessible'
    'fa-university'                  = 'ti-building-bank'
    'fa-unlink'                      = 'ti-unlink'
    'fa-unlock'                      = 'ti-lock-open'
    'fa-unlock-alt'                  = 'ti-lock-open'
    'fa-upload'                      = 'ti-upload'
    'fa-usd-circle'                  = 'ti-coin'
    'fa-user'                        = 'ti-user'
    'fa-user-alt'                    = 'ti-user'
    'fa-user-alt-slash'              = 'ti-user-off'
    'fa-user-check'                  = 'ti-user-check'
    'fa-user-circle'                 = 'ti-user-circle'
    'fa-user-clock'                  = 'ti-calendar-clock'
    'fa-user-cog'                    = 'ti-user-cog'
    'fa-user-edit'                   = 'ti-user-edit'
    'fa-user-friends'                = 'ti-users'
    'fa-user-graduate'               = 'ti-school'
    'fa-user-lock'                   = 'ti-user-shield'
    'fa-user-minus'                  = 'ti-user-minus'
    'fa-user-nurse'                  = 'ti-nurse'
    'fa-user-plus'                   = 'ti-user-plus'
    'fa-user-secret'                 = 'ti-spy'
    'fa-user-shield'                 = 'ti-user-shield'
    'fa-user-slash'                  = 'ti-user-off'
    'fa-user-tag'                    = 'ti-user-dollar'
    'fa-user-tie'                    = 'ti-tie'
    'fa-user-times'                  = 'ti-user-x'
    'fa-users'                       = 'ti-users'
    'fa-users-class'                 = 'ti-chalkboard-teacher'
    'fa-utensils'                    = 'ti-tools-kitchen-2'
    'fa-vector-square'               = 'ti-vector'
    'fa-venus'                       = 'ti-venus'
    'fa-venus-mars'                  = 'ti-friends'
    'fa-vial'                        = 'ti-test-pipe'
    'fa-video'                       = 'ti-video'
    'fa-video-camera'                = 'ti-video'
    'fa-video-plus'                  = 'ti-video-plus'
    'fa-video-slash'                 = 'ti-video-off'
    'fa-vihara'                      = 'ti-building-pavilion'
    'fa-virus'                       = 'ti-virus'
    'fa-virus-slash'                 = 'ti-virus-off'
    'fa-voicemail'                   = 'ti-record-mail'
    'fa-volleyball-ball'             = 'ti-ball-volleyball'
    'fa-volume-down'                 = 'ti-volume-2'
    'fa-volume-mute'                 = 'ti-volume-3'
    'fa-volume-off'                  = 'ti-volume-off'
    'fa-volume-up'                   = 'ti-volume'
    'fa-vote-yea'                    = 'ti-checkbox'
    'fa-vr-cardboard'                = 'ti-cardboards'
    'fa-walking'                     = 'ti-walk'
    'fa-wallet'                      = 'ti-wallet'
    'fa-warehouse'                   = 'ti-building-warehouse'
    'fa-warning'                     = 'ti-alert-triangle'
    'fa-watch'                       = 'ti-device-watch'
    'fa-water'                       = 'ti-ripple'
    'fa-wave-square'                 = 'ti-wave-square'
    'fa-weight'                      = 'ti-weight'
    'fa-weight-hanging'              = 'ti-weight'
    'fa-wheelchair'                  = 'ti-wheelchair'
    'fa-wifi'                        = 'ti-wifi'
    'fa-wind'                        = 'ti-wind'
    'fa-window-close'                = 'ti-square-x'
    'fa-window-maximize'             = 'ti-window-maximize'
    'fa-window-minimize'             = 'ti-window-minimize'
    'fa-window-restore'              = 'ti-restore'
    'fa-wine-bottle'                 = 'ti-bottle'
    'fa-wine-glass'                  = 'ti-glass-full'
    'fa-won-sign'                    = 'ti-currency-won'
    'fa-wordpress'                   = 'ti-brand-wordpress'
    'fa-wrench'                      = 'ti-tool'
    'fa-yen-sign'                    = 'ti-currency-yen'
    'fa-yin-yang'                    = 'ti-yin-yang'
}

# ---------------------------------------------------------------------------
# Names Font Awesome renamed, pointed at whatever the map above already says for
# the older spelling.
#
# Kept apart from that map on purpose. Everything above came out of a mapping table
# mechanically; everything here is an assertion that two Font Awesome names are the
# same glyph, which is a claim about Font Awesome's own release history and wants to
# be read as one. Each is a documented rename, and each resolves to the target the
# older name already resolves to, so no new Tabler glyph is chosen here -- which
# also means these icons come out consistent with the ones Rock's own migration
# already converted, rather than merely defensible on their own.
#
# What is deliberately NOT here: fa-chevron-double-down, fa-arrow-alt-left,
# fa-arrow-alt-to-left, fa-exclamation-square, fa-times-square, fa-microphone-stand,
# fa-sun-cloud, fa-leaf-heart, fa-whistle, fa-guitars, fa-ring, fa-computer-speaker,
# fa-value-absolute and fa-envelope-open-dollar. Those are Font Awesome Pro glyphs
# with no Tabler counterpart, or a counterpart that drops part of the drawing.
# Picking one would be a taste decision wearing a lookup table's clothes, so they go
# on the review sheet instead and keep rendering their Font Awesome glyph until
# somebody decides.
#
# Nor are fa-facebook and fa-twitter. Tabler draws both, as ti-brand-facebook and
# ti-brand-twitter, but Rock's mapping table carries no brand icon at all, so there
# is no existing target for an alias to inherit. Adding them would mean choosing a
# glyph here, which is the one thing this block does not do.
#
# fa-rockrms is Rock's own brand mark and has no substitute anywhere.
# ---------------------------------------------------------------------------
$iconRenames = @{
    'fa-magnifying-glass'           = 'fa-search'            # Font Awesome 6
    'fa-arrow-up-right-from-square' = 'fa-external-link-alt' # Font Awesome 6
    'fa-cake-candles'               = 'fa-birthday-cake'     # Font Awesome 6
    'fa-sign-in-alt'                = 'fa-sign-in'           # Font Awesome 5
    'fa-folder-o'                   = 'fa-folder'            # Font Awesome 4, where -o meant the regular weight
    'fa-circle-check'               = 'fa-check-circle'      # Font Awesome 6
    'fa-times-circle-o'             = 'fa-times-circle'      # Font Awesome 4
    'fa-chain'                      = 'fa-link'              # Font Awesome 4 carried both spellings
}

function Get-IconTokenMap {
    <#
        .SYNOPSIS
            Reduces the whole-value table to bare `fa-check` -> `ti-check` pairs, for
            markup that carries no weight class.

        .DESCRIPTION
            Derived rather than written out a second time, so the two cannot disagree.

            A name is only included where every weight the table lists for it agreed
            on one Tabler glyph. Two do not: `far fa-calendar-edit` and
            `fas fa-calendar-edit` were given different glyphs by hand, as were the
            two spellings of `fa-users-cog`. Those names are left out entirely, so
            markup writing them without a weight is reported for a human rather than
            resolved by whichever row happened to be read last.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter( Mandatory = $true )]
        [hashtable] $WeightedMap
    )

    $weightTokens = @(
        'fa', 'fas', 'far', 'fal', 'fab', 'fad', 'fat',
        'fa-solid', 'fa-regular', 'fa-light', 'fa-brands', 'fa-duotone', 'fa-thin', 'fa-sharp'
    )
    $modifierPattern = '^fa-(fw|lg|sm|xs|\d+x|spin|spin-pulse|spin-reverse|pulse|beat|beat-fade|fade|bounce|shake|flip|border|inverse|li|ul|stack|stack-1x|stack-2x|pull-left|pull-right|rotate-\d+|rotate-by|flip-horizontal|flip-vertical|flip-both|swap-opacity|fixed-width)$'

    $seen = @{}
    foreach ( $key in $WeightedMap.Keys ) {
        $icons = @( $key -split '\s+' | Where-Object {
            $_ -like 'fa-*' -and $weightTokens -notcontains $_ -and $_ -notmatch $modifierPattern
        } )
        $targets = @( $WeightedMap[$key] -split '\s+' | Where-Object { $_ -like 'ti-*' } )
        if ( $icons.Count -ne 1 -or $targets.Count -ne 1 ) {
            continue
        }

        if ( -not $seen.ContainsKey( $icons[0] ) ) {
            $seen[$icons[0]] = New-Object System.Collections.Generic.HashSet[string]
        }
        [void] $seen[$icons[0]].Add( $targets[0] )
    }

    $map = @{}
    foreach ( $name in $seen.Keys ) {
        if ( $seen[$name].Count -eq 1 ) {
            $map[$name] = @( $seen[$name] )[0]
        }
    }

    return $map
}

function Convert-MarkupIconClass {
    <#
        .SYNOPSIS
            Rewrites Font Awesome icon classes to Tabler inside one block of markup.

        .DESCRIPTION
            Returns the new text plus what it did and what it refused to do. The
            document is returned unchanged unless at least one class attribute
            converted completely.

            Only the inside of an HTML class attribute is in scope. A Font Awesome
            name in a stylesheet rule, in prose, or being assembled by script is not
            reachable from here, which is the point.

        .PARAMETER Markup
            The document to rewrite.

        .PARAMETER WeightedMap
            The whole-value table, keyed `fa fa-check`. The weight is part of the key
            because two of the mappings disagree across weights.

        .PARAMETER TokenMap
            `fa-check` -> `ti-check`, for markup carrying no weight class.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter( Mandatory = $true )]
        [AllowEmptyString()]
        [AllowNull()]
        [string] $Markup,

        [Parameter( Mandatory = $true )]
        [hashtable] $WeightedMap,

        [Parameter( Mandatory = $true )]
        [hashtable] $TokenMap
    )

    $review = New-Object System.Collections.ArrayList
    $converted = New-Object System.Collections.ArrayList

    if ( [string]::IsNullOrEmpty( $Markup ) ) {
        return @{ Text = $Markup; Converted = $converted; NeedsReview = $review }
    }

    # A weight class carries no glyph of its own, so it is only ever rewritten as a
    # consequence of the icon beside it being rewritten. Both the v4/v5 spelling and
    # the v6 spelling appear in this data.
    $weightTokens = @(
        'fa', 'fas', 'far', 'fal', 'fab', 'fad', 'fat',
        'fa-solid', 'fa-regular', 'fa-light', 'fa-brands', 'fa-duotone', 'fa-thin', 'fa-sharp'
    )

    # Font Awesome's utility classes. These size, align, spin and stack a glyph
    # rather than choosing one. Tabler has no equivalent and Rock still ships the
    # Font Awesome stylesheet, so they are carried through untouched -- which is what
    # the column conversion already did with fa-fw.
    $modifierPattern = '^fa-(fw|lg|sm|xs|\d+x|spin|spin-pulse|spin-reverse|pulse|beat|beat-fade|fade|bounce|shake|flip|border|inverse|li|ul|stack|stack-1x|stack-2x|pull-left|pull-right|rotate-\d+|rotate-by|flip-horizontal|flip-vertical|flip-both|swap-opacity|fixed-width)$'

    $classAttribute = [regex] '(?is)\bclass\s*=\s*(["''])(.*?)\1'
    $attributes = @( $classAttribute.Matches( $Markup ) )
    if ( $attributes.Count -eq 0 ) {
        return @{ Text = $Markup; Converted = $converted; NeedsReview = $review }
    }

    $text = $Markup

    # Backwards, so an earlier attribute's offsets are still valid after a later one
    # has been spliced out.
    for ( $index = $attributes.Count - 1; $index -ge 0; $index-- ) {
        $attribute = $attributes[$index]
        $value = $attribute.Groups[2].Value

        $tokens = @( [regex]::Matches( $value, '\S+' ) )
        if ( $tokens.Count -eq 0 ) {
            continue
        }

        $icons = @()
        $weights = @()
        $malformed = @()
        foreach ( $token in $tokens ) {
            if ( $weightTokens -contains $token.Value ) {
                $weights += , $token
                continue
            }
            if ( $token.Value -match $modifierPattern ) {
                continue
            }
            if ( $token.Value -like 'fa-*' ) {
                # A plain class name and nothing else. Splitting on whitespace inside a
                # Lava expression produces tokens like "fa-handshake'" from
                # {{ x | Default:'fa fa-handshake' }}, where the quote belongs to the
                # Lava literal rather than to the class. Those miss the lookup and so
                # fail safe, but only by accident, and they report a glyph name that
                # does not exist. Refusing them on shape says what actually happened
                # and closes the whole family rather than the one case that was found.
                if ( $token.Value -notmatch '^fa-[a-z0-9-]+$' ) {
                    $malformed += , $token
                    continue
                }
                $icons += , $token
            }
        }

        # An expression builds this class list, so the tokens around it are fragments
        # of Lava or script rather than classes. A human decides what it should say.
        if ( $malformed.Count -gt 0 ) {
            [void] $review.Add( @{
                Value = $value
                Reason = 'class built by an expression, not a plain class list'
            } )
            continue
        }

        # Nothing Font Awesome here. An attribute already carrying `ti ti-check` lands
        # on this line too, which is what makes a second run a no-op.
        if ( $icons.Count -eq 0 ) {
            continue
        }

        # An element renders one glyph, so a second icon name means the markup was
        # already wrong and the shape this table is keyed on does not hold.
        if ( $icons.Count -gt 1 ) {
            [void] $review.Add( @{ Value = $value; Reason = 'more than one icon class on one element' } )
            continue
        }
        if ( $weights.Count -gt 1 ) {
            [void] $review.Add( @{ Value = $value; Reason = 'more than one weight class on one element' } )
            continue
        }

        $icon = $icons[0]
        $weight = if ( $weights.Count -eq 1 ) { $weights[0] } else { $null }

        $newIcon = $null
        if ( $null -ne $weight ) {
            $key = '{0} {1}' -f $weight.Value, $icon.Value
            if ( $WeightedMap.ContainsKey( $key ) ) {
                $newIcon = @( $WeightedMap[$key] -split '\s+' | Where-Object { $_ -like 'ti-*' } )[0]
            }
        }
        if ( $null -eq $newIcon -and $TokenMap.ContainsKey( $icon.Value ) ) {
            $newIcon = $TokenMap[$icon.Value]
        }
        if ( [string]::IsNullOrEmpty( $newIcon ) ) {
            [void] $review.Add( @{ Value = $value; Reason = "no Tabler glyph for $($icon.Value)" } )
            continue
        }

        # Without a weight class there is no token to turn into `ti`, and `ti` is what
        # carries the font-family, so it is inserted ahead of the name instead.
        $replacements = @()
        if ( $null -ne $weight ) {
            $replacements += , @{ At = $weight; New = 'ti' }
            $replacements += , @{ At = $icon; New = $newIcon }
        }
        else {
            $replacements += , @{ At = $icon; New = "ti $newIcon" }
        }

        # Spliced by offset rather than rebuilt from a token list, so the original
        # spacing inside the attribute survives. Irregular spacing is real in this
        # data and a normalised diff would bury the change that matters.
        $newValue = $value
        foreach ( $replacement in ( $replacements | Sort-Object { - $_.At.Index } ) ) {
            $newValue = $newValue.Substring( 0, $replacement.At.Index ) +
                $replacement.New +
                $newValue.Substring( $replacement.At.Index + $replacement.At.Length )
        }

        [void] $converted.Add( @{ From = $value; To = $newValue } )

        $start = $attribute.Groups[2].Index
        $text = $text.Substring( 0, $start ) + $newValue + $text.Substring( $start + $attribute.Groups[2].Length )
    }

    return @{ Text = $text; Converted = $converted; NeedsReview = $review }
}

function Get-SqlIdentifier {
    <#
        .SYNOPSIS
            Quotes an identifier for interpolation into dynamic SQL. Table and column
            names cannot be parameterised, so they are escaped instead.
    #>
    param( [Parameter( Mandatory = $true )][string]$Name )
    return '[' + $Name.Replace( ']', ']]' ) + ']'
}

function Resolve-RockConnectionString {
    <#
        .SYNOPSIS
            Finds a connection string without ever returning it through a log.
    #>
    param(
        [Parameter( Mandatory = $false )][string]$Supplied,
        [Parameter( Mandatory = $false )][string]$ConfigPath
    )

    if ( -not [string]::IsNullOrWhiteSpace( $Supplied ) ) {
        return $Supplied
    }

    $fromEnvironment = [Environment]::GetEnvironmentVariable( 'ROCK_DB_CONNECTION_STRING' )
    if ( -not [string]::IsNullOrWhiteSpace( $fromEnvironment ) ) {
        return $fromEnvironment
    }

    if ( -not [string]::IsNullOrWhiteSpace( $ConfigPath ) ) {
        if ( -not ( Test-Path -LiteralPath $ConfigPath ) ) {
            throw "No connection string. -WebConnectionStringsPath was given as '$ConfigPath' and there is no file there. Set `$env:ROCK_DB_CONNECTION_STRING instead."
        }

        [xml]$document = Get-Content -LiteralPath $ConfigPath -Raw
        $entry = $document.connectionStrings.add | Where-Object { $_.name -eq 'RockContext' } | Select-Object -First 1
        if ( $null -eq $entry ) {
            throw "No connection string. '$ConfigPath' has no connectionStrings entry named RockContext. Set `$env:ROCK_DB_CONNECTION_STRING instead."
        }

        return $entry.connectionString
    }

    throw "No connection string. Set `$env:ROCK_DB_CONNECTION_STRING, or pass -ConnectionString, or point -WebConnectionStringsPath at a web.ConnectionStrings.config."
}

# ---------------------------------------------------------------------------
# What this script is allowed to rewrite.
#
# Named one at a time rather than found by pattern. The survey that produced this
# list also turned up ExceptionLog.Description with 437 matching rows: a Font
# Awesome class inside the text of an exception Rock recorded months ago.
# Rewriting that would not fix an icon, it would falsify a log -- and a script
# that discovers its own targets has no way to know the difference. So the list is
# written out, and a column that is not on it is not touched however much it looks
# like markup.
#
# Kept out on purpose, with the reason, because the next person to read this will
# wonder:
#
#   ExceptionLog.Description        a record of what happened, not a template
#   PersonPreference.Value          per-user grid and filter state, rewritten by
#                                   Rock itself on next use; not worth the risk
#   ReportField.Selection           a serialised field configuration, where the
#                                   class is one member of a JSON document
#   Site.AdditionalSettings         same shape, same reason
#   ServiceJobHistory.StatusMessage another log, 2,339 rows of it
#   InteractionComponent.Name       a name that happens to contain the text, not
#                                   markup and not rendered as an icon
#   LavaShortcode.Parameters        a delimited list of parameter defaults; one
#                                   row matches and it is left for a human
#   Communication.Message           a sent email, 673,858 rows of it, and a record
#   Communication.Subject           of what actually went out rather than a template
#   AttributeValue*Historical,      every one of these is a log, an audit row, an
#   History.*, WorkflowLog.LogText, analytics snapshot or a workflow instance --
#   AuditDetail.*, Interaction.*,   things that record what happened. None of them
#   CommunicationRecipient.*,       renders an icon anybody is looking at, and all
#   AnalyticsSource*, Workflow.*    of them are large enough that a mistake would be
#                                   expensive to undo
#
# The four Attribute.DefaultPersisted*Value columns are excluded for a different
# reason worth stating separately: they are not authored at all. Rock derives them
# from DefaultValue and keeps them as a render cache, which is why 53 of them match
# while only 24 DefaultValue rows do -- the cache has fanned one authored value out
# into several rendered forms. Rewriting a cache entry would be overwritten the
# next time Rock regenerates it, and rewriting it *well* would still leave
# DefaultValue holding the old class. So this script rewrites DefaultValue and sets
# IsDefaultPersistedValueDirty, which is documented on the model as meaning the
# persisted values are out of sync with DefaultValue. Rock rebuilds them from there.
#
# AttributeValue.Persisted*Value are excluded on exactly the same grounds, and
# AttributeValue.Value carries IsPersistedValueDirty for exactly the same reason.
# The column conversion already flags that column this way, so this is the
# established handling rather than a new one.
# ---------------------------------------------------------------------------
$targets = @(
    # Block-level content. This is the bulk of it and the most visible.
    @{ Schema = 'dbo'; Table = 'HtmlContent';                 Column = 'Content' }
    @{ Schema = 'dbo'; Table = 'Block';                       Column = 'PreHtml' }
    @{ Schema = 'dbo'; Table = 'Block';                       Column = 'PostHtml' }
    @{ Schema = 'dbo'; Table = 'Page';                        Column = 'HeaderContent' }

    # Workflow entry forms. The header and footer are authored HTML; the attribute
    # PreHtml is the per-field markup around a form control.
    @{ Schema = 'dbo'; Table = 'WorkflowActionForm';          Column = 'Header' }
    @{ Schema = 'dbo'; Table = 'WorkflowActionForm';          Column = 'Footer' }
    @{ Schema = 'dbo'; Table = 'WorkflowActionFormAttribute'; Column = 'PreHtml' }

    # Lava templates that ship rendered markup.
    @{ Schema = 'dbo'; Table = 'LavaShortcode';               Column = 'Markup' }
    @{ Schema = 'dbo'; Table = 'LavaShortcode';               Column = 'Documentation' }
    @{ Schema = 'dbo'; Table = 'LavaEndpoint';                Column = 'CodeTemplate' }
    @{ Schema = 'dbo'; Table = 'StepType';                    Column = 'CardLavaTemplate' }
    @{ Schema = 'dbo'; Table = 'GroupType';                   Column = 'GroupViewLavaTemplate' }
    @{ Schema = 'dbo'; Table = 'AttributeMatrixTemplate';     Column = 'FormattedLava' }
    @{ Schema = 'dbo'; Table = 'EntityType';                  Column = 'IndexResultTemplate' }
    @{ Schema = 'dbo'; Table = 'InteractionChannel';          Column = 'ComponentListTemplate' }
    @{ Schema = 'dbo'; Table = 'InteractionChannel';          Column = 'InteractionDetailTemplate' }
    @{ Schema = 'dbo'; Table = 'InteractionChannel';          Column = 'InteractionListTemplate' }
    @{ Schema = 'dbo'; Table = 'FinancialStatementTemplate';  Column = 'ReportTemplate' }

    # Email bodies. A template is edited and resent; a sent Communication is a
    # record of what went out and is deliberately not here.
    @{ Schema = 'dbo'; Table = 'SystemCommunication';         Column = 'Body' }
    @{ Schema = 'dbo'; Table = 'CommunicationTemplate';       Column = 'Message' }

    # Help and description text that renders as HTML in the admin UI.
    @{ Schema = 'dbo'; Table = 'DefinedType';                 Column = 'HelpText' }
    @{ Schema = 'dbo'; Table = 'DefinedValue';                Column = 'Description' }
    @{ Schema = 'dbo'; Table = 'RegistrationTemplateFormField'; Column = 'PostText' }

    # Attribute configuration. DefaultValue is the authored one, and DirtyColumn
    # tells the apply path to flag Rock's render cache stale in the same statement
    # -- see the note above the exclusions. Description and PreHtml are plain
    # authored markup with no cache behind them, so they carry no flag.
    @{ Schema = 'dbo'; Table = 'Attribute';                   Column = 'DefaultValue'
       DirtyColumn = 'IsDefaultPersistedValueDirty' }
    @{ Schema = 'dbo'; Table = 'Attribute';                   Column = 'Description' }
    @{ Schema = 'dbo'; Table = 'Attribute';                   Column = 'PreHtml' }

    # A qualifier value is field-type configuration rather than a document, and it
    # is on this list only because the transform cannot reach anything that is not
    # inside a class attribute. A qualifier holding a bare 'fa-check' is left alone
    # by construction; one holding class="fa fa-check" is markup by any reading.
    @{ Schema = 'dbo'; Table = 'AttributeQualifier';          Column = 'Value' }

    # 542 rows, the largest single source of markup icons in the catalog and the
    # direct analogue of Attribute.DefaultValue above -- same cache, same flag, same
    # reasoning. Scanning it costs 47 seconds despite 16.4 million rows, because the
    # LIKE prefilter runs in the database and only the matches come back.
    @{ Schema = 'dbo'; Table = 'AttributeValue';              Column = 'Value'
       DirtyColumn = 'IsPersistedValueDirty' }
)

if (-not [string]::IsNullOrWhiteSpace($Table)) {
    $targets = @($targets | Where-Object { $_.Table -eq $Table })
    if ($targets.Count -eq 0) {
        throw "-Table was given as '$Table' and no target in this script names that table."
    }
}

$resolvedConnectionString = Resolve-RockConnectionString -Supplied $ConnectionString -ConfigPath $WebConnectionStringsPath

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if ([string]::IsNullOrWhiteSpace($RollbackScriptPath)) {
    $RollbackScriptPath = Join-Path $PSScriptRoot "Rollback-RockIconMarkup-$stamp.sql"
}
if ([string]::IsNullOrWhiteSpace($ReviewSheetPath)) {
    $ReviewSheetPath = Join-Path $PSScriptRoot "Review-RockIconMarkup-$stamp.csv"
}

# Named for the run that filled it, so two runs cannot overwrite each other's
# originals and the rollback for each is unambiguous.
$backupTable = "__IconMarkupBackup_$stamp"

$connection = New-Object System.Data.SqlClient.SqlConnection $resolvedConnectionString
$connection.Open()

function Invoke-Read {
    <#
        .SYNOPSIS
            Runs a reader and returns rows as hashtables. Reads only: this is the one
            execution path allowed before the -Apply gate.
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Query,
        [Parameter(Mandatory = $false)][hashtable]$Parameters = @{}
    )

    $command = $connection.CreateCommand()
    $command.CommandText = $Query
    $command.CommandTimeout = $CommandTimeoutSeconds
    foreach ($key in $Parameters.Keys) {
        [void]$command.Parameters.AddWithValue($key, $Parameters[$key])
    }

    $rows = New-Object System.Collections.ArrayList
    $reader = $command.ExecuteReader()
    try {
        while ($reader.Read()) {
            $row = @{}
            for ($i = 0; $i -lt $reader.FieldCount; $i++) {
                $row[$reader.GetName($i)] = if ($reader.IsDBNull($i)) { $null } else { $reader.GetValue($i) }
            }
            [void]$rows.Add($row)
        }
    }
    finally {
        $reader.Close()
        $command.Dispose()
    }

    return , $rows
}

# The catalog check comes before everything else. Refusing the wrong catalog has to
# happen before the script reads anything from it.
$catalogRows = Invoke-Read -Query 'SELECT DB_NAME() AS CatalogName;'
$actualCatalog = [string]$catalogRows[0]['CatalogName']
if ($actualCatalog -ne $ExpectedCatalog) {
    $connection.Close()
    throw "Refusing to continue. -ExpectedCatalog is '$ExpectedCatalog' and this connection is on '$actualCatalog'."
}

# The derived tokens first, then the wider map over the top. They agree wherever
# they overlap, so the order is documentation rather than a tie-break -- and the
# names Get-IconTokenMap drops for disagreeing across weights are absent from both,
# so neither step can put them back.
$tokenMap = Get-IconTokenMap -WeightedMap $conversionTable
foreach ( $name in $iconNameMap.Keys ) {
    $tokenMap[$name] = $iconNameMap[$name]
}

# Last, because an alias is only worth anything once the name it points at has been
# resolved. A rename whose target went missing is a broken entry rather than a
# silent no-op, so it stops the run here instead of turning up as a review row that
# blames the markup.
foreach ( $alias in $iconRenames.Keys ) {
    $canonical = $iconRenames[$alias]
    if ( -not $tokenMap.ContainsKey( $canonical ) ) {
        throw "The rename $alias points at $canonical, which is not in the map. Fix the rename list before running."
    }
    $tokenMap[$alias] = $tokenMap[$canonical]
}

Write-Host "Catalog:  $actualCatalog"
Write-Host "Mode:     $(if ($Apply) { 'APPLY' } else { 'dry run' })"
Write-Host ("Table:    {0} weighted value(s), {1} derived token(s)" -f $conversionTable.Count, $tokenMap.Count)
Write-Host ("Targets:  {0} column(s)" -f $targets.Count)
Write-Host ''
# A superset of what the transform can convert, used only to keep the reader from
# dragging every row of every target back over the wire. A class attribute always
# puts a space, a quote or a '>' in front of the name, and an attribute the
# transform would rewrite therefore always matches one of these. The transform, not
# this predicate, decides what actually changes.
$iconPredicates = @('% fa-%', '%"fa-%', "%''fa-%", '%>fa-%')

$plan = New-Object System.Collections.ArrayList
$reviewRows = New-Object System.Collections.ArrayList
$summary = New-Object System.Collections.ArrayList

foreach ($target in $targets) {
    $qualified = (Get-SqlIdentifier $target.Schema) + '.' + (Get-SqlIdentifier $target.Table)
    $column = Get-SqlIdentifier $target.Column

    # A target that no longer exists is a stale list, not a reason to carry on. The
    # Id requirement is not a formality: a markup document cannot be addressed by
    # its own value the way a short class string can, so a table without an Id has
    # no safe way to be written or reversed.
    $shape = Invoke-Read -Query @"
SELECT
    (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(@name) AND name = @column) AS HasColumn,
    (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(@name) AND name = 'Id') AS HasId;
"@ -Parameters @{ '@name' = "$($target.Schema).$($target.Table)"; '@column' = $target.Column }

    if ([int]$shape[0]['HasColumn'] -eq 0) {
        $connection.Close()
        throw "Target $qualified.$column is in this script's list and not in the catalog. The list is stale; fix it before running."
    }
    if ([int]$shape[0]['HasId'] -eq 0) {
        $connection.Close()
        throw "Target $qualified has no Id column, so a row there cannot be addressed or reversed."
    }

    # A DirtyColumn that has been renamed out from under this script would mean the
    # cache is never invalidated and the old icon keeps rendering from it. Silent,
    # and indistinguishable from the conversion not having worked.
    if (-not [string]::IsNullOrWhiteSpace($target.DirtyColumn)) {
        $hasFlag = Invoke-Read -Query "SELECT COUNT(*) AS HasFlag FROM sys.columns WHERE object_id = OBJECT_ID(@name) AND name = @flag;" `
            -Parameters @{ '@name' = "$($target.Schema).$($target.Table)"; '@flag' = $target.DirtyColumn }
        if ([int]$hasFlag[0]['HasFlag'] -eq 0) {
            $connection.Close()
            throw "Target $qualified declares $($target.DirtyColumn) as its cache-invalidation column and the catalog has no such column."
        }
    }

    $likes = ($iconPredicates | ForEach-Object { "$column LIKE '$_'" }) -join ' OR '
    $rows = Invoke-Read -Query "SELECT [Id], $column AS MarkupValue FROM $qualified WHERE $column IS NOT NULL AND ($likes);"

    $changedRows = 0
    $convertedHere = 0
    $reviewHere = 0

    foreach ($row in $rows) {
        $original = [string]$row['MarkupValue']
        $result = Convert-MarkupIconClass -Markup $original -WeightedMap $conversionTable -TokenMap $tokenMap

        foreach ($item in $result.NeedsReview) {
            $reviewHere++
            [void]$reviewRows.Add([pscustomobject]@{
                Kind   = 'review'
                Table  = $target.Table
                Column = $target.Column
                Id     = $row['Id']
                From   = $item.Value
                To     = ''
                Note   = $item.Reason
            })
        }

        if ($result.Text -eq $original) {
            continue
        }

        $changedRows++
        foreach ($item in $result.Converted) {
            $convertedHere++
            [void]$reviewRows.Add([pscustomobject]@{
                Kind   = 'convert'
                Table  = $target.Table
                Column = $target.Column
                Id     = $row['Id']
                From   = $item.From
                To     = $item.To
                Note   = ''
            })
        }

        [void]$plan.Add(@{
            Schema  = $target.Schema
            Table   = $target.Table
            Column  = $target.Column
            Target  = $qualified
            Id      = $row['Id']
            NewText = $result.Text
            DirtyColumn = $target.DirtyColumn
        })
    }

    [void]$summary.Add([pscustomobject]@{
        Target    = "$($target.Table).$($target.Column)"
        Scanned   = $rows.Count
        Rows      = $changedRows
        Converted = $convertedHere
        Review    = $reviewHere
    })
}

$summary | Format-Table -AutoSize | Out-String | Write-Host

$totalRows = ($plan | Measure-Object).Count
$totalConverted = @($reviewRows | Where-Object { $_.Kind -eq 'convert' }).Count
$totalReview = @($reviewRows | Where-Object { $_.Kind -eq 'review' }).Count

Write-Host ("Rows to rewrite:        {0}" -f $totalRows)
Write-Host ("Class attributes:       {0}" -f $totalConverted)
Write-Host ("Left for a human:       {0}" -f $totalReview)

if ($totalReview -gt 0) {
    Write-Host ''
    Write-Host 'Not converted, by reason:'
    $reviewRows |
        Where-Object { $_.Kind -eq 'review' } |
        Group-Object Note |
        Sort-Object Count -Descending |
        ForEach-Object { Write-Host ("  {0,5}  {1}" -f $_.Count, $_.Name) }
}

$reviewRows | Export-Csv -LiteralPath $ReviewSheetPath -NoTypeInformation -Encoding UTF8
Write-Host ''
Write-Host "Review sheet written to: $ReviewSheetPath"
Write-Host 'That sheet is the artefact to read before applying. It holds prod content, so it does not belong in the repository.'

# The rollback goes to disk before anything is written, so a run that dies part way
# through is still reversible.
#
# It restores from a snapshot table rather than from values written into this file.
# A markup document runs to tens of kilobytes, and a SQL script that carries a few
# hundred of them inline is both unreadable and exposed to the truncation rules for
# long string literals. The snapshot is filled inside the same transaction as the
# writes, so either both happened or neither did.
$rollbackLines = New-Object System.Collections.ArrayList
[void]$rollbackLines.Add('-- Rollback for Convert-RockIconMarkup.ps1')
[void]$rollbackLines.Add("-- Catalog:   $actualCatalog")
[void]$rollbackLines.Add("-- Generated: $(Get-Date -Format 's')")
[void]$rollbackLines.Add("-- Restores every row this run rewrote, from the snapshot it took first.")
[void]$rollbackLines.Add('--')
[void]$rollbackLines.Add('-- IsDefaultPersistedValueDirty is deliberately not restored. It is a cache flag,')
[void]$rollbackLines.Add('-- not content: leaving it set costs one regeneration from whatever DefaultValue')
[void]$rollbackLines.Add('-- holds after this script runs, which is correct either way. Clearing it while')
[void]$rollbackLines.Add('-- the cache still held the converted render would be the unsafe direction.')
[void]$rollbackLines.Add('--')
[void]$rollbackLines.Add("-- If the run stopped at the dry run, dbo.$backupTable was never created and")
[void]$rollbackLines.Add('-- there is nothing to restore: nothing was changed.')
[void]$rollbackLines.Add('')
[void]$rollbackLines.Add('BEGIN TRANSACTION;')

foreach ($group in ($plan | Group-Object { "$($_.Schema)|$($_.Table)|$($_.Column)" })) {
    $first = $group.Group[0]
    $quotedColumn = Get-SqlIdentifier $first.Column
    [void]$rollbackLines.Add('')
    [void]$rollbackLines.Add("-- $($first.Table).$($first.Column): $($group.Count) row(s)")
    [void]$rollbackLines.Add("UPDATE t SET t.$quotedColumn = b.[OriginalValue]")
    [void]$rollbackLines.Add("FROM $($first.Target) t")
    [void]$rollbackLines.Add("JOIN [dbo].[$backupTable] b ON b.[SourceId] = t.[Id]")
    [void]$rollbackLines.Add("WHERE b.[SourceTable] = N'$($first.Table)' AND b.[SourceColumn] = N'$($first.Column)';")
}

[void]$rollbackLines.Add('')
[void]$rollbackLines.Add('COMMIT TRANSACTION;')
[void]$rollbackLines.Add('')
[void]$rollbackLines.Add('-- Once the site has been checked and the restore is not wanted:')
[void]$rollbackLines.Add("-- DROP TABLE [dbo].[$backupTable];")
$rollbackLines | Out-File -FilePath $RollbackScriptPath -Encoding UTF8
Write-Host "Rollback written to:     $RollbackScriptPath"

if (-not $Apply) {
    Write-Host ''
    Write-Host 'Dry run. Nothing was changed. Re-run with -Apply to write.'
    $connection.Close()
    return
}

if ($totalRows -eq 0) {
    Write-Host ''
    Write-Host 'Nothing to do.'
    $connection.Close()
    return
}

Write-Host ''
Write-Host '--- Applying ---'

$transaction = $connection.BeginTransaction()
try {
    $createCommand = $connection.CreateCommand()
    $createCommand.Transaction = $transaction
    $createCommand.CommandTimeout = $CommandTimeoutSeconds
    $createCommand.CommandText = @"
CREATE TABLE [dbo].[$backupTable] (
    [BackupId]      int IDENTITY(1,1) NOT NULL,
    [SourceTable]   sysname NOT NULL,
    [SourceColumn]  sysname NOT NULL,
    [SourceId]      int NOT NULL,
    [OriginalValue] nvarchar(max) NULL
);
"@
    [void]$createCommand.ExecuteNonQuery()
    $createCommand.Dispose()

    # Read straight out of the target rather than writing back what this script read
    # earlier, so the snapshot is what is actually there at the moment of the write.
    foreach ($group in ($plan | Group-Object { "$($_.Schema)|$($_.Table)|$($_.Column)" })) {
        $first = $group.Group[0]
        $quotedColumn = Get-SqlIdentifier $first.Column
        $idList = ($group.Group | ForEach-Object { [int]$_.Id }) -join ', '

        $snapshotCommand = $connection.CreateCommand()
        $snapshotCommand.Transaction = $transaction
        $snapshotCommand.CommandTimeout = $CommandTimeoutSeconds
        $snapshotCommand.CommandText = @"
INSERT INTO [dbo].[$backupTable] ([SourceTable], [SourceColumn], [SourceId], [OriginalValue])
SELECT @table, @column, [Id], $quotedColumn FROM $($first.Target) WHERE [Id] IN ($idList);
"@
        [void]$snapshotCommand.Parameters.AddWithValue('@table', $first.Table)
        [void]$snapshotCommand.Parameters.AddWithValue('@column', $first.Column)
        $captured = $snapshotCommand.ExecuteNonQuery()
        $snapshotCommand.Dispose()

        if ($captured -ne $group.Count) {
            throw "Snapshot for $($first.Table).$($first.Column) captured $captured row(s) for $($group.Count) planned. Refusing to write without a complete original."
        }
    }

    Write-Host ("Snapshot taken into [dbo].[{0}]: {1} row(s)." -f $backupTable, $totalRows)

    $written = 0
    foreach ($entry in $plan) {
        $quotedColumn = Get-SqlIdentifier $entry.Column
        $updateCommand = $connection.CreateCommand()
        $updateCommand.Transaction = $transaction
        $updateCommand.CommandTimeout = $CommandTimeoutSeconds
        # The flag rides in the same statement as the value it describes, so there is
        # no window where the new markup is stored against a cache still marked
        # clean -- in that window Rock would keep serving the old icon from cache.
        $setClause = "$quotedColumn = @new"
        if (-not [string]::IsNullOrWhiteSpace($entry.DirtyColumn)) {
            $setClause += ', ' + (Get-SqlIdentifier $entry.DirtyColumn) + ' = 1'
        }
        $updateCommand.CommandText = "UPDATE $($entry.Target) SET $setClause WHERE [Id] = @id;"

        # Typed explicitly. Inferred from the value, a long document can be sent as
        # nvarchar(4000) and silently truncate the tail of the markup.
        $newParameter = $updateCommand.Parameters.Add('@new', [System.Data.SqlDbType]::NVarChar, -1)
        $newParameter.Value = $entry.NewText
        [void]$updateCommand.Parameters.AddWithValue('@id', [int]$entry.Id)

        $written += $updateCommand.ExecuteNonQuery()
        $updateCommand.Dispose()
    }

    if ($written -ne $totalRows) {
        throw "Planned $totalRows row(s) and wrote $written. Rolling back."
    }

    $transaction.Commit()
    Write-Host ''
    Write-Host ("Committed. {0} row(s) rewritten, {1} class attribute(s) converted." -f $written, $totalConverted)
    Write-Host 'Rock caches rendered markup, so the change is not visible until the application domain recycles.'
    Write-Host ''
    Write-Host "Originals are in [dbo].[$backupTable]. Drop it once the site has been checked:"
    Write-Host "  DROP TABLE [dbo].[$backupTable];"
}
catch {
    $transaction.Rollback()
    Write-Host 'Failed. The transaction was rolled back and nothing was changed.'
    throw
}
finally {
    $connection.Close()
}
