<template>
    <transition enter-active-class="fadeInUp" leave-active-class="fadeOutDown">
        <div v-show="show" class="slot-editor">
            <div class="header">
                <img class="pick-champion" :src="championIcon(current.championId)">
                <div class="pick-text">
                    <span class="pick-title">{{ slotIndex === 0 ? "First" : "Second" }} pick</span>
                    <span class="pick-detail">{{ championName || "No champion" }} · {{ roleName(current.positionPreference) }}</span>
                </div>
            </div>

            <!-- The close arrow sits with the roles, since the lobby's Leave button covers the header's right side. -->
            <div class="roles">
                <highlightable v-for="role in ROLES" :key="role.key">
                    <img :src="roleImage(role.key)" :title="role.name" :class="{ selected: current.positionPreference === role.key }" @click="setRole(role.key)">
                </highlightable>
                <highlightable>
                    <i class="ion-chevron-down close" title="Close" @click="$emit('close')"></i>
                </highlightable>
            </div>

            <div class="tabs">
                <a v-for="t in TABS" :key="t.key" :class="{ active: tab === t.key }" @click="tab = t.key">{{ t.name }}</a>
            </div>

            <!-- Only rendered while open, so the champion portraits don't load in the background. -->
            <div class="content" v-if="show">
                <template v-if="tab === 'champion'">
                    <input class="search" :value="search" @input="search = $event.target.value" placeholder="Search" @focus="setTyping(true)" @blur="setTyping(false)">
                    <div class="champion-grid">
                        <div v-for="champ in filteredChampions" :key="champ.id" class="champion"
                             :class="{ selected: current.championId === champ.id }" @click="setChampion(champ.id)">
                            <img :src="championIcon(champ.id)">
                            <span>{{ champ.name }}</span>
                        </div>
                    </div>
                    <p v-if="!champions.length" class="empty">Loading champions…</p>
                </template>

                <template v-else-if="tab === 'skin'">
                    <p v-if="!current.championId" class="empty">Pick a champion first.</p>
                    <div v-else class="skin-grid">
                        <div v-for="skin in skins" :key="skin.id" class="skin"
                             :class="{ selected: current.skinId === skin.id }" @click="setSkin(skin.id)">
                            <img :src="asset(skin.tilePath)">
                            <span>{{ skin.name }}</span>
                        </div>
                    </div>
                </template>

                <template v-else-if="tab === 'spells'">
                    <div class="spell-keys">
                        <div v-for="n in [1, 2]" :key="n" class="spell-key" :class="{ active: editingSpell === n }" @click="editingSpell = n">
                            <img v-if="spellIcon(n === 1 ? current.spell1 : current.spell2)" :src="spellIcon(n === 1 ? current.spell1 : current.spell2)">
                            <div v-else class="spell-placeholder">?</div>
                            <span>{{ n === 1 ? "D" : "F" }} · {{ spellName(n === 1 ? current.spell1 : current.spell2) }}</span>
                        </div>
                    </div>
                    <div class="spell-grid">
                        <div v-for="spell in availableSpells" :key="spell.id" class="spell"
                             :class="{ selected: current.spell1 === spell.id || current.spell2 === spell.id }" @click="setSpell(spell.id)">
                            <img :src="asset(spell.iconPath)">
                            <span>{{ spell.name }}</span>
                        </div>
                    </div>
                </template>

                <template v-else-if="tab === 'runes'">
                    <div class="current-runes">
                        <img v-if="keystoneIcon(currentPerks && currentPerks.perkIds)" :src="keystoneIcon(currentPerks && currentPerks.perkIds)">
                        <span>{{ currentRunePageName }}</span>
                    </div>
                    <lcu-button class="edit-runes" @click="editingRunes = true">Edit Runes</lcu-button>

                    <span class="section-header">Use a rune page</span>
                    <div class="rune-page" v-for="page in runePages" :key="page.id"
                         :class="{ selected: isCurrentRunePage(page) }" @click="setRunePage(page)">
                        <img v-if="keystoneIcon(page.selectedPerkIds)" :src="keystoneIcon(page.selectedPerkIds)">
                        <div v-else class="keystone-placeholder"></div>
                        <span>{{ page.name }}</span>
                        <i v-if="isCurrentRunePage(page)" class="ion-checkmark"></i>
                    </div>
                    <p v-if="!runePages.length" class="empty">No complete rune pages yet.</p>
                </template>
            </div>

            <slot-rune-editor
                    :show="show && editingRunes"
                    :perks="currentPerks"
                    @change="setPerks($event)"
                    @close="editingRunes = false">
            </slot-rune-editor>
        </div>
    </transition>
</template>

<script lang="ts" src="./slot-editor.ts"></script>

<style lang="stylus" scoped>
    .fadeInUp, .fadeOutDown
        animation-duration 0.4s !important

    $gold = #c8aa6e
    $text = #f0e6d3
    $muted = #a09b8c

    .slot-editor
        position absolute
        top 0
        left 0
        right 0
        bottom 0
        z-index 3
        display flex
        flex-direction column
        background-image url(../../static/magic-background.jpg)
        background-repeat no-repeat
        background-size cover
        color $text

    // As tall as the lobby header, leaving its right side free for the lobby's Leave button.
    .header
        box-sizing border-box
        min-height 165px
        display flex
        flex-direction row
        align-items center
        padding 20px 260px 20px 32px
        border-bottom 1px solid alpha($gold, 0.5)

        .pick-champion
            width 120px
            height 120px
            border-radius 50%
            border 3px solid $gold
            box-sizing border-box

        .pick-text
            flex 1
            min-width 0
            display flex
            flex-direction column
            margin-left 28px

        .pick-title
            font-family "LoL Display", serif
            font-size 40px
            letter-spacing 0.15em
            text-transform uppercase
            color $gold

        .pick-detail
            margin-top 6px
            font-family "LoL Body", sans-serif
            font-size 52px
            white-space nowrap
            overflow hidden
            text-overflow ellipsis

    .roles
        display flex
        justify-content space-around
        align-items center
        padding 24px 20px

        .close
            display block
            width 100px
            line-height 100px
            text-align center
            font-size 64px
            color $gold

        img
            width 100px
            height 100px
            opacity 0.45
            transition opacity 0.2s ease

            &.selected
                opacity 1

    .tabs
        display flex
        border-bottom 1px solid alpha($gold, 0.3)

        a
            flex 1
            text-align center
            padding 24px 0
            font-family "LoL Display", serif
            font-size 42px
            letter-spacing 0.08em
            text-transform uppercase
            color $muted
            border-bottom 4px solid transparent

            &.active
                color $text
                border-bottom-color $gold

    .content
        flex 1
        overflow-y scroll
        -webkit-overflow-scrolling touch
        padding 32px 24px 220px 24px // room to scroll past the lobby's Find Match button

    .empty
        text-align center
        font-size 44px
        color $muted

    .search
        box-sizing border-box
        width 100%
        height 110px
        margin-bottom 32px
        padding 0 32px
        font-size 48px
        color $text
        background rgba(1, 10, 19, 0.7)
        border 2px solid alpha($gold, 0.6)

    .champion-grid, .spell-grid
        display grid
        grid-template-columns repeat(4, 1fr)
        grid-gap 28px 16px

    .champion, .spell
        display flex
        flex-direction column
        align-items center
        min-width 0

        img
            width 150px
            height 150px
            box-sizing border-box
            border 3px solid transparent
            border-radius 50%

        span
            max-width 100%
            margin-top 10px
            font-size 34px
            color $muted
            white-space nowrap
            overflow hidden
            text-overflow ellipsis

        &.selected img
            border-color $gold

        &.selected span
            color $text

    .skin-grid
        display grid
        grid-template-columns repeat(2, 1fr)
        grid-gap 24px

    .skin
        position relative
        border 3px solid transparent

        img
            display block
            width 100%
            height auto

        span
            position absolute
            left 0
            right 0
            bottom 0
            padding 12px 16px
            font-size 36px
            background linear-gradient(to top, rgba(1, 10, 19, 0.9), transparent)

        &.selected
            border-color $gold

    .spell-keys
        display flex
        justify-content center
        margin-bottom 40px

        .spell-key
            display flex
            flex-direction column
            align-items center
            margin 0 40px
            padding 16px
            border-bottom 4px solid transparent

            &.active
                border-bottom-color $gold

            img, .spell-placeholder
                width 140px
                height 140px
                box-sizing border-box
                border 3px solid $gold

            .spell-placeholder
                display flex
                align-items center
                justify-content center
                font-size 70px
                color $muted
                background rgba(1, 10, 19, 0.7)

            span
                margin-top 12px
                font-size 38px

    .spell img
        border-radius 0

    .current-runes
        display flex
        align-items center
        justify-content center
        margin-bottom 40px
        font-size 48px

        img
            width 110px
            height 110px
            margin-right 20px

    .edit-runes
        display block
        margin 0 auto 48px auto

    .section-header
        display block
        margin-bottom 16px
        font-family "LoL Display", serif
        font-size 40px
        letter-spacing 0.1em
        text-transform uppercase
        color $gold

    .rune-page
        display flex
        align-items center
        padding 20px 8px
        border-bottom 1px solid alpha($gold, 0.25)
        font-size 46px

        img, .keystone-placeholder
            width 96px
            height 96px
            margin-right 24px
            flex-shrink 0

        span
            flex 1
            min-width 0
            white-space nowrap
            overflow hidden
            text-overflow ellipsis

        i
            color $gold
            font-size 56px
            margin-left 16px

        &.selected span
            color $gold
</style>
