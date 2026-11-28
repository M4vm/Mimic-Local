<template>
    <transition enter-active-class="fadeInUp" leave-active-class="fadeOutDown">
        <div v-show="show" class="slot-rune-editor">
            <div class="topbar">
                <highlightable class="close">
                    <i class="ion-chevron-down" @click="$emit('close')" title="Close without saving"></i>
                </highlightable>
                <span class="title">Edit runes</span>
            </div>

            <div class="content" v-if="show">
                <p v-if="!trees.length" class="empty">Loading runes…</p>

                <template v-else>
                    <span class="section-header">Primary</span>
                    <div class="trees">
                        <img v-for="tree in trees" :key="'p' + tree.id" :src="icon(tree)" :title="tree.name"
                             :class="{ selected: page.perkStyle === tree.id }" @click="selectPrimaryTree(tree.id)">
                    </div>
                    <div class="row" v-for="(slot, idx) in treeSlots(page.perkStyle)" :key="'pr' + idx" :class="{ keystones: idx === 0 }">
                        <div v-for="rune in slot.runes" :key="rune.id" class="rune" :class="{ selected: page.perkIds[idx] === rune.id }"
                             @click="selectPrimaryRune(idx, rune.id)">
                            <img :src="icon(rune)" :title="rune.name">
                            <span>{{ rune.name }}</span>
                        </div>
                    </div>

                    <span class="section-header">Secondary</span>
                    <div class="trees">
                        <img v-for="tree in trees" :key="'s' + tree.id" :src="icon(tree)" :title="tree.name"
                             :class="{ selected: page.perkSubStyle === tree.id, disabled: page.perkStyle === tree.id }"
                             @click="selectSecondaryTree(tree.id)">
                    </div>
                    <div class="row" v-for="(slot, idx) in treeSlots(page.perkSubStyle).slice(1)" :key="'sr' + idx">
                        <div v-for="rune in slot.runes" :key="rune.id" class="rune"
                             :class="{ selected: page.perkIds[4] === rune.id || page.perkIds[5] === rune.id }"
                             @click="selectSecondaryRune(rune.id)">
                            <img :src="icon(rune)" :title="rune.name">
                            <span>{{ rune.name }}</span>
                        </div>
                    </div>

                    <span class="section-header">Stats</span>
                    <div class="row stats" v-for="(options, idx) in statRows" :key="'st' + idx">
                        <div v-for="(option, optionIdx) in options" :key="optionIdx" class="rune"
                             :class="{ selected: page.perkIds[6 + idx] === option }" @click="selectStat(idx, option)">
                            <img v-if="icon(statRune(option))" :src="icon(statRune(option))" :title="statName(option)">
                            <div v-else class="placeholder"></div>
                            <span>{{ statName(option) }}</span>
                        </div>
                    </div>

                    <!-- At the end of the scroll, so the lobby's Find Match button never covers it. -->
                    <lcu-button class="save" :disabled="!changed" @click="save">Save Runes</lcu-button>
                </template>
            </div>
        </div>
    </transition>
</template>

<script lang="ts" src="./slot-rune-editor.ts"></script>

<style lang="stylus" scoped>
    .fadeInUp, .fadeOutDown
        animation-duration 0.4s !important

    $gold = #c8aa6e
    $text = #f0e6d3
    $muted = #a09b8c

    .slot-rune-editor
        position absolute
        top 0
        left 0
        right 0
        bottom 0
        z-index 5
        display flex
        flex-direction column
        background-image url(../../static/magic-background.jpg)
        background-repeat no-repeat
        background-size cover
        color $text

    // As tall as the lobby header, leaving its right side free for the lobby's Leave button.
    // The down arrow closes the editor, like pulling a sheet down.
    .topbar
        box-sizing border-box
        min-height 165px
        display flex
        align-items center
        padding 20px 260px 20px 16px
        border-bottom 1px solid rgba(200, 170, 110, 0.5)

        .close i
            display block
            padding 16px 28px
            font-size 64px
            color $gold

        .title
            margin-left 8px
            font-family "LoL Display", serif
            font-size 48px
            letter-spacing 0.15em
            text-transform uppercase
            white-space nowrap

    .save
        display block
        margin 48px auto 0 auto

    // The bottom padding leaves room to scroll the save button above the lobby's Find Match button.
    .content
        flex 1
        overflow-y scroll
        -webkit-overflow-scrolling touch
        padding 24px 24px 220px 24px

    .empty
        text-align center
        font-size 44px
        color $muted

    .section-header
        display block
        margin 24px 0 20px 0
        font-family "LoL Display", serif
        font-size 40px
        letter-spacing 0.1em
        text-transform uppercase
        color $gold

    .trees
        display flex
        justify-content space-around
        padding-bottom 24px
        border-bottom 1px solid rgba(200, 170, 110, 0.3)

        img
            width 100px
            height 100px
            filter grayscale(100%)
            opacity 0.6
            transition 0.2s ease

            &.selected
                filter none
                opacity 1

            &.disabled
                opacity 0.2

    .row
        display flex
        justify-content space-around
        padding 24px 0

    .rune
        flex 1
        min-width 0
        display flex
        flex-direction column
        align-items center

        img, .placeholder
            width 110px
            height 110px
            box-sizing border-box
            border 3px solid transparent
            border-radius 50%
            filter grayscale(100%)
            opacity 0.55
            transition 0.2s ease

        span
            max-width 95%
            margin-top 10px
            font-size 30px
            text-align center
            color $muted

        &.selected img, &.selected .placeholder
            filter none
            opacity 1
            border-color $gold

        &.selected span
            color $text

    .keystones .rune img
        width 150px
        height 150px

    .stats .rune img, .stats .rune .placeholder
        width 80px
        height 80px
</style>
