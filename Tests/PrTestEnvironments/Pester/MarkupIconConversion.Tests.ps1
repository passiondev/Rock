<#
    Convert-RockIconMarkup.ps1 rewrites Font Awesome classes inside stored HTML and
    Lava. Unlike the column conversion beside it, it cannot compare a whole cell
    against a table: the icon is a few tokens inside a document, and everything
    around them has to come back byte-identical.

    That makes the transform the whole of the risk, and it is the one part of the
    script that can be tested without a catalog. The dangerous outcomes are not
    "an icon did not convert" -- they are:

      * a stylesheet rule rewritten, so every Font Awesome icon on the site stops
        rendering, including the ones nobody asked to convert
      * half an attribute rewritten, so `ti` sits beside a `fa-` name and the
        element renders an empty box
      * a Lava expression that builds a class name at runtime mangled into text
      * whitespace or surrounding markup "tidied" on the way through, so the diff
        an operator reviews is not the diff that gets written

    Every one of those is a silent success as far as a row count is concerned. So
    the assertions below are mostly about what the transform refuses to do.

    The function is lifted out with Import-ScriptFunction, the way every other
    suite here reaches into a script. It takes its maps as parameters and reads no
    script-scope state, so nothing needs to be -Supplied.
#>

BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ScriptFunctions.psm1') -Force

    $script:ScriptPath = Get-RepositoryPath 'Deployment/Database/Convert-RockIconMarkup.ps1'

    . (Import-ScriptFunction -Path $script:ScriptPath -Name 'Convert-MarkupIconClass', 'Get-IconTokenMap')

    # A small map for the logic, so a failure names the rule that broke rather than
    # some unrelated icon.
    $script:Weighted = @{
        'fa fa-check'          = 'ti ti-check'
        'fas fa-user'          = 'ti ti-user'
        'fab fa-slack'         = 'ti ti-brand-slack'
        'far fa-calendar-edit' = 'ti ti-calendar-up'
        'fas fa-calendar-edit' = 'ti ti-calendar-week'
    }
    $script:Tokens = Get-IconTokenMap -WeightedMap $script:Weighted

    # The real table, read out of the script itself, for the assertions that are
    # about the shipped data rather than about the algorithm.
    $source = Get-Content -LiteralPath $script:ScriptPath -Raw
    $start = $source.IndexOf('$conversionTable = @{')
    $open = $source.IndexOf('@{', $start)
    $depth = 0
    $end = $open
    while ($true) {
        if ($source[$end] -eq '{') { $depth++ }
        elseif ($source[$end] -eq '}') { $depth--; if ($depth -eq 0) { break } }
        $end++
    }
    $script:RealMap = Invoke-Expression $source.Substring($open, $end - $open + 1)
    $script:RealTokens = Get-IconTokenMap -WeightedMap $script:RealMap

    # The wider name map, and the classes the shipped font actually defines.
    $nameStart = $source.IndexOf('$iconNameMap = @{')
    $nameOpen = $source.IndexOf('@{', $nameStart)
    $depth = 0
    $nameEnd = $nameOpen
    while ($true) {
        if ($source[$nameEnd] -eq '{') { $depth++ }
        elseif ($source[$nameEnd] -eq '}') { $depth--; if ($depth -eq 0) { break } }
        $nameEnd++
    }
    $script:NameMap = Invoke-Expression $source.Substring($nameOpen, $nameEnd - $nameOpen + 1)

    $renameStart = $source.IndexOf('$iconRenames = @{')
    $renameOpen = $source.IndexOf('@{', $renameStart)
    $depth = 0
    $renameEnd = $renameOpen
    while ($true) {
        if ($source[$renameEnd] -eq '{') { $depth++ }
        elseif ($source[$renameEnd] -eq '}') { $depth--; if ($depth -eq 0) { break } }
        $renameEnd++
    }
    $script:Renames = Invoke-Expression $source.Substring($renameOpen, $renameEnd - $renameOpen + 1)

    $fontCss = Get-Content -LiteralPath (Get-RepositoryPath 'Rock.Frontend.Styles/src/styles/styles-v2/icons/tabler-icon.css') -Raw
    $script:FontClasses = New-Object System.Collections.Generic.HashSet[string]
    foreach ($match in ([regex] '\.(ti-[a-z0-9-]+)').Matches($fontCss)) {
        [void] $script:FontClasses.Add($match.Groups[1].Value)
    }

    # The target allowlist, pulled out by AST rather than by text matching so that
    # reformatting the list cannot quietly stop these assertions from seeing it.
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($script:ScriptPath, [ref]$null, [ref]$null)
    # Three statements in the script assign to $targets -- one inside the transform
    # and one that applies the -Table filter -- so the predicate asks for the literal
    # list by a table only it names. Indexed rather than Select-Object -First,
    # which aborts a Pester run (pester/Pester#2669).
    $assignment = @($ast.FindAll({
        param($node)
        $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and
        $node.Left.Extent.Text -eq '$targets' -and
        $node.Right.Extent.Text -match "Table = 'HtmlContent'"
    }, $true))
    $assignment.Count | Should -Be 1
    $script:RealTargets = @(Invoke-Expression $assignment[0].Right.Extent.Text)

    function Convert-Sample {
        param([string]$Markup)
        return Convert-MarkupIconClass -Markup $Markup -WeightedMap $script:Weighted -TokenMap $script:Tokens
    }
}

Describe 'What the transform refuses to touch' {
    It 'leaves a stylesheet rule alone' {
        # The rule that makes the glyph render. Rewriting it is how a conversion
        # takes out the icons it was not asked to convert.
        $css = '.fa-check:before { content: "\f00c"; } .fa fa-check { color: red; }'
        (Convert-Sample $css).Text | Should -BeExactly $css
    }

    It 'leaves prose that names a class alone' {
        $prose = '<p>Set the Icon CSS Class to fa fa-check and save.</p>'
        (Convert-Sample $prose).Text | Should -BeExactly $prose
    }

    It 'does not match className in script' {
        $js = '<script>el.className = "fa fa-check";</script>'
        (Convert-Sample $js).Text | Should -BeExactly $js
    }

    It 'leaves a name inside a non-class attribute alone' {
        $markup = '<i id="fa-check" data-icon="fa fa-check" title="fa fa-check"></i>'
        (Convert-Sample $markup).Text | Should -BeExactly $markup
    }
}

Describe 'Conversion inside a class attribute' {
    It 'converts the v4 form' {
        (Convert-Sample '<i class="fa fa-check"></i>').Text | Should -BeExactly '<i class="ti ti-check"></i>'
    }

    It 'converts a weighted form' {
        (Convert-Sample '<i class="fas fa-user"></i>').Text | Should -BeExactly '<i class="ti ti-user"></i>'
    }

    It 'converts inside single quotes' {
        (Convert-Sample "<i class='fas fa-user'></i>").Text | Should -BeExactly "<i class='ti ti-user'></i>"
    }

    It 'inserts the base class when the markup carries no weight' {
        # `ti` is what carries the font-family. Replacing the name alone renders
        # nothing at all.
        (Convert-Sample '<i class="fa-check"></i>').Text | Should -BeExactly '<i class="ti ti-check"></i>'
    }

    It 'converts the v6 two-token form' {
        (Convert-Sample '<i class="fa-solid fa-check"></i>').Text | Should -BeExactly '<i class="ti ti-check"></i>'
    }

    It 'keeps the classes that are not Font Awesome' {
        (Convert-Sample '<span class="btn btn-primary fa fa-check pull-right"></span>').Text |
            Should -BeExactly '<span class="btn btn-primary ti ti-check pull-right"></span>'
    }

    It 'keeps Font Awesome utility classes, as the column conversion did' {
        (Convert-Sample '<i class="fa fa-check fa-fw fa-2x fa-spin"></i>').Text |
            Should -BeExactly '<i class="ti ti-check fa-fw fa-2x fa-spin"></i>'
    }

    It 'preserves irregular spacing inside the attribute' {
        (Convert-Sample '<i class="fa   fa-check"></i>').Text | Should -BeExactly '<i class="ti   ti-check"></i>'
    }

    It 'converts every attribute in a document' {
        $markup = '<i class="fa fa-check"></i><b>x</b><i class="fas fa-user"></i>'
        (Convert-Sample $markup).Text | Should -BeExactly '<i class="ti ti-check"></i><b>x</b><i class="ti ti-user"></i>'
    }

    It 'leaves everything outside the attribute byte-identical' {
        $markup = "<div>`r`n  café &amp; <!-- fa fa-check -->`r`n  <i class=`"fa fa-check`"></i>`r`n</div>"
        $result = (Convert-Sample $markup).Text
        $result | Should -BeExactly $markup.Replace('class="fa fa-check"', 'class="ti ti-check"')
    }
}

Describe 'An attribute converts completely or not at all' {
    It 'leaves an unmapped name entirely alone' {
        # Not `ti fa-nonexistent`. A half-converted attribute renders an empty box,
        # which is worse than the Font Awesome icon continuing to render.
        $markup = '<i class="fa fa-nonexistent"></i>'
        $result = Convert-Sample $markup
        $result.Text | Should -BeExactly $markup
        $result.NeedsReview.Count | Should -Be 1
    }

    It 'does not mangle a class name built by Lava' {
        $markup = '<i class="fa fa-{{ item.IconName }}"></i>'
        $result = Convert-Sample $markup
        $result.Text | Should -BeExactly $markup
        $result.NeedsReview.Count | Should -Be 1
    }

    It 'refuses two icon names on one element' {
        $markup = '<i class="fa fa-check fa-user"></i>'
        $result = Convert-Sample $markup
        $result.Text | Should -BeExactly $markup
        $result.NeedsReview[0].Reason | Should -Match 'more than one icon'
    }

    It 'refuses two weight classes on one element' {
        $markup = '<i class="fa fas fa-check"></i>'
        $result = Convert-Sample $markup
        $result.Text | Should -BeExactly $markup
        $result.NeedsReview[0].Reason | Should -Match 'more than one weight'
    }

    It 'converts the good attribute and leaves the bad one, in the same document' {
        $markup = '<i class="fa fa-check"></i><i class="fa fa-nonexistent"></i>'
        $result = Convert-Sample $markup
        $result.Text | Should -BeExactly '<i class="ti ti-check"></i><i class="fa fa-nonexistent"></i>'
        $result.Converted.Count | Should -Be 1
        $result.NeedsReview.Count | Should -Be 1
    }
}

Describe 'Running it twice changes nothing the second time' {
    It 'leaves already-converted markup alone' {
        (Convert-Sample '<i class="ti ti-check"></i>').Text | Should -BeExactly '<i class="ti ti-check"></i>'
    }

    It 'is idempotent over a mixed document' {
        $markup = '<i class="fa fa-check fa-fw"></i><i class="ti ti-user"></i><i class="fa fa-nonexistent"></i>'
        $once = (Convert-Sample $markup).Text
        $twice = (Convert-Sample $once)
        $twice.Text | Should -BeExactly $once
        $twice.Converted.Count | Should -Be 0
    }
}

Describe 'The weight is part of the key' {
    It 'gives the two calendar-edit weights their own glyphs' {
        # Hand-picked differently by staff. Keying on the bare name would silently
        # pick whichever row was read last.
        (Convert-Sample '<i class="far fa-calendar-edit"></i>').Text | Should -BeExactly '<i class="ti ti-calendar-up"></i>'
        (Convert-Sample '<i class="fas fa-calendar-edit"></i>').Text | Should -BeExactly '<i class="ti ti-calendar-week"></i>'
    }

    It 'refuses the name when no weight says which was meant' {
        $markup = '<i class="fa-calendar-edit"></i>'
        $result = Convert-Sample $markup
        $result.Text | Should -BeExactly $markup
        $result.NeedsReview.Count | Should -Be 1
    }
}

Describe 'The shipped table' {
    It 'is the same table the column conversion uses' {
        # Two tables that disagree produce a site where the same icon renders one
        # way in a column and another way in markup.
        $sibling = Get-RepositoryPath 'Deployment/Database/Convert-RockFontAwesomeToTabler.ps1'
        $siblingSource = Get-Content -LiteralPath $sibling -Raw
        $open = $siblingSource.IndexOf('@{', $siblingSource.IndexOf('$conversionTable = @{'))
        $depth = 0
        $end = $open
        while ($true) {
            if ($siblingSource[$end] -eq '{') { $depth++ }
            elseif ($siblingSource[$end] -eq '}') { $depth--; if ($depth -eq 0) { break } }
            $end++
        }
        $siblingMap = Invoke-Expression $siblingSource.Substring($open, $end - $open + 1)

        $script:RealMap.Count | Should -Be $siblingMap.Count
        foreach ($key in $siblingMap.Keys) {
            $script:RealMap[$key] | Should -BeExactly $siblingMap[$key] -Because "$key must map the same way in both scripts"
        }
    }

    It 'drops the names whose weights disagree, rather than picking one' {
        $script:RealTokens.ContainsKey('fa-calendar-edit') | Should -BeFalse
        $script:RealTokens.ContainsKey('fa-users-cog') | Should -BeFalse
    }

    It 'derives a token for the names that agree' {
        $script:RealTokens['fa-check'] | Should -BeExactly 'ti-check'
    }

    It 'never maps a name to a class that is not Tabler' {
        foreach ($key in $script:RealMap.Keys) {
            $script:RealMap[$key] | Should -Match '(^|\s)ti(\s|$)' -Because "$key must produce the ti base class"
        }
    }
}

Describe 'The target allowlist' {

    It 'names every column explicitly rather than discovering them' {
        # If this ever became a pattern match over sys.columns, the survey's
        # ExceptionLog.Description rows would be rewritten on the next run.
        $script:RealTargets.Count | Should -BeGreaterThan 20
        $script:RealTargets | ForEach-Object {
            $_.Table | Should -Not -BeNullOrEmpty
            $_.Column | Should -Not -BeNullOrEmpty
        }
    }

    It 'keeps the log tables out' {
        # These three matched the survey and must never be on the list. A log that
        # has been edited to say something other than what happened is worse than
        # a stale icon in a log.
        $excluded = @(
            'ExceptionLog.Description',
            'ServiceJobHistory.StatusMessage',
            'InteractionComponent.Name'
        )
        foreach ($name in $excluded) {
            ($script:RealTargets | ForEach-Object { "$($_.Table).$($_.Column)" }) |
                Should -Not -Contain $name
        }
    }

    It 'keeps the serialised configuration columns out' {
        $excluded = @(
            'PersonPreference.Value',
            'ReportField.Selection',
            'Site.AdditionalSettings',
            'LavaShortcode.Parameters'
        )
        foreach ($name in $excluded) {
            ($script:RealTargets | ForEach-Object { "$($_.Table).$($_.Column)" }) |
                Should -Not -Contain $name
        }
    }

    It 'rewrites Attribute.DefaultValue and not the cache derived from it' {
        $names = $script:RealTargets | ForEach-Object { "$($_.Table).$($_.Column)" }
        $names | Should -Contain 'Attribute.DefaultValue'

        # 53 of these matched the survey against 24 authored values, because the
        # cache fans one value out into several rendered forms. Rock regenerates
        # them; writing to them directly would be undone and would leave
        # DefaultValue still holding the old class.
        $cacheColumns = @(
            'Attribute.DefaultPersistedTextValue',
            'Attribute.DefaultPersistedHtmlValue',
            'Attribute.DefaultPersistedCondensedTextValue',
            'Attribute.DefaultPersistedCondensedHtmlValue'
        )
        foreach ($name in $cacheColumns) {
            $names | Should -Not -Contain $name
        }
    }

    It 'flags the cache stale on exactly the columns the caches are derived from' {
        $flagged = @($script:RealTargets |
            ForEach-Object { "$($_.Table).$($_.Column) -> $($_.DirtyColumn)" | Where-Object { $_ -notmatch '-> $' } })
        $flagged | Should -Be @(
            'Attribute.DefaultValue -> IsDefaultPersistedValueDirty',
            'AttributeValue.Value -> IsPersistedValueDirty'
        )
    }

    It 'rewrites AttributeValue.Value and not the cache derived from it' {
        $names = $script:RealTargets | ForEach-Object { "$($_.Table).$($_.Column)" }
        $names | Should -Contain 'AttributeValue.Value'
        foreach ($name in @(
            'AttributeValue.PersistedTextValue',
            'AttributeValue.PersistedHtmlValue',
            'AttributeValue.PersistedCondensedTextValue',
            'AttributeValue.PersistedCondensedHtmlValue'
        )) {
            $names | Should -Not -Contain $name
        }
    }

    It 'keeps sent communications out' {
        # 673,858 rows recording what actually went out to people.
        $names = $script:RealTargets | ForEach-Object { "$($_.Table).$($_.Column)" }
        $names | Should -Not -Contain 'Communication.Message'
        $names | Should -Not -Contain 'Communication.Subject'
    }

    It 'does not flag the Attribute columns that have no cache behind them' {
        # Description and PreHtml render straight from the column. Marking the
        # persisted values dirty for those would force a pointless regeneration.
        $unflagged = @($script:RealTargets |
            Where-Object { $_.Table -eq 'Attribute' -and $_.Column -ne 'DefaultValue' })
        $unflagged.Count | Should -Be 2
        $unflagged | ForEach-Object { $_.DirtyColumn | Should -BeNullOrEmpty }
    }

    It 'names no column twice' {
        $names = $script:RealTargets | ForEach-Object { "$($_.Table).$($_.Column)" }
        ($names | Sort-Object -Unique).Count | Should -Be $names.Count
    }
}

Describe 'Every glyph this script can write exists in the shipped font' {

    It 'found the font stylesheet to check against' {
        # If this file ever moves, the assertions below would pass vacuously against
        # an empty set, which is the one way this guard could fail quietly.
        $script:FontClasses.Count | Should -BeGreaterThan 1000
    }

    It 'names a real class for every entry in the wider map' {
        # Rock shipped five rows naming a class the font does not define, and the
        # migration wrote all five into live data, where they render as nothing.
        # That is worse than the Font Awesome icon they replaced, because a Font
        # Awesome class still renders -- v19 loads both fonts. So the whole map is
        # checked rather than the part of it that has been exercised.
        $missing = @($script:NameMap.Keys |
            Where-Object { -not $script:FontClasses.Contains($script:NameMap[$_]) } |
            Sort-Object |
            ForEach-Object { "$_ -> $($script:NameMap[$_])" })
        $missing | Should -BeNullOrEmpty
    }

    It 'names a real class for every entry in the weighted table' {
        $missing = @($script:RealMap.Keys | ForEach-Object {
            $targets = @($script:RealMap[$_] -split '\s+' | Where-Object { $_ -like 'ti-*' })
            foreach ($target in $targets) {
                if (-not $script:FontClasses.Contains($target)) { "$_ -> $target" }
            }
        } | Sort-Object)
        $missing | Should -BeNullOrEmpty
    }

    It 'carries the five classes Rock got wrong, in their repaired spelling' {
        # Named rather than counted, so that a future refresh of the map from a
        # database that has not been repaired fails here instead of silently
        # reintroducing the glyphs that render as nothing.
        $script:NameMap['fa-sync'] | Should -Be 'ti-refresh'
        $script:NameMap['fa-toggle-on'] | Should -Be 'ti-toggle-right'
        $script:NameMap['fa-chalkboard-teacher'] | Should -Be 'ti-chalkboard-teacher'
        $script:NameMap['fa-broadcast-tower'] | Should -Be 'ti-building-broadcast-tower'
        $script:NameMap['fa-fax'] | Should -Be 'ti-device-landline-phone'
    }

    It 'still refuses the two names whose weights disagree' {
        $script:NameMap.ContainsKey('fa-calendar-edit') | Should -BeFalse
        $script:NameMap.ContainsKey('fa-users-cog') | Should -BeFalse
    }
}

Describe 'A class attribute an expression builds' {

    It 'refuses the Lava default that whitespace-splitting breaks apart' {
        # Production has ten of these. Splitting on whitespace yields "fa-handshake'",
        # which is not a glyph name and never was.
        $markup = '<i class="{{ cr.IconCssClass | Default:' + "'" + 'fa fa-handshake' + "'" + ' }}"></i>'
        $result = Convert-Sample -Markup $markup
        $result.Text | Should -Be $markup
        $result.NeedsReview.Count | Should -Be 1
        $result.NeedsReview[0].Reason | Should -Be 'class built by an expression, not a plain class list'
    }

    It 'refuses a name a Lava tag is interpolated into' {
        $markup = '<i class="fa fa-{{ item.Suffix }}"></i>'
        $result = Convert-Sample -Markup $markup
        $result.Text | Should -Be $markup
        $result.NeedsReview[0].Reason | Should -Be 'class built by an expression, not a plain class list'
    }

    It 'refuses a class list a Lava conditional assembles' {
        $markup = '<i class="{% if x %}fa fa-check{% else %}fa fa-times{% endif %}"></i>'
        $result = Convert-Sample -Markup $markup
        $result.Text | Should -Be $markup
        $result.NeedsReview.Count | Should -Be 1
    }

    It 'still converts a plain class list that sits beside a Lava tag' {
        # The expression contributes no fa- token of its own, so there is nothing
        # ambiguous about the icon and the conversion is safe.
        $result = Convert-Sample -Markup '<i class="fa fa-check {{ extra }}"></i>'
        $result.Text | Should -Be '<i class="ti ti-check {{ extra }}"></i>'
        $result.NeedsReview.Count | Should -Be 0
    }
}

Describe 'The Font Awesome renames' {

    It 'points every alias at a name the map resolves' {
        # The script throws on this rather than carrying on, so the same condition is
        # asserted here to catch it at commit time instead of at run time.
        $dangling = @($script:Renames.Keys |
            Where-Object { -not $script:NameMap.ContainsKey($script:Renames[$_]) })
        $dangling | Should -BeNullOrEmpty
    }

    It 'introduces no Tabler glyph of its own' {
        # The whole point of the block: an alias inherits a target, it does not pick
        # one. If an entry ever names a ti- class directly it has stopped being a
        # rename and become an unreviewed mapping.
        foreach ($alias in $script:Renames.Keys) {
            $script:Renames[$alias] | Should -BeLike 'fa-*'
        }
    }

    It 'aliases nothing the map already knows' {
        # An alias for a name that resolves on its own would silently override the
        # real mapping.
        $shadowed = @($script:Renames.Keys | Where-Object { $script:NameMap.ContainsKey($_) })
        $shadowed | Should -BeNullOrEmpty
    }

    It 'leaves the glyphs that have no Tabler counterpart alone' {
        # Named so that adding one later is a deliberate edit to this test rather
        # than something that slips in with a map refresh.
        $undecided = @(
            'fa-chevron-double-down', 'fa-arrow-alt-left', 'fa-arrow-alt-to-left',
            'fa-exclamation-square', 'fa-times-square', 'fa-microphone-stand',
            'fa-sun-cloud', 'fa-leaf-heart', 'fa-whistle', 'fa-guitars', 'fa-ring',
            'fa-computer-speaker', 'fa-value-absolute', 'fa-envelope-open-dollar',
            'fa-facebook', 'fa-twitter', 'fa-rockrms'
        )
        foreach ($name in $undecided) {
            $script:NameMap.ContainsKey($name) | Should -BeFalse
            $script:Renames.ContainsKey($name) | Should -BeFalse
        }
    }
}
