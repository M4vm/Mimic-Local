<template>
    <div class="lobby-member">
        <div class="left">
            <img :src="summonerIcon">
            <span class="name">
                <i v-if="member.isLeader" class="ion-ribbon-b"></i>
                {{ name }}
            </span>
        </div>

        <div class="right">
            <!-- Your own roles open the role picker. -->
            <template v-if="showPositions && member.isLocalMember">
                <highlightable>
                    <img
                        class="role"
                        @click="$emit('roles', true)"
                        :src="roleImage(member.firstPositionPreference)">
                </highlightable>

                <highlightable>
                    <img
                        class="role"
                        v-if="member.firstPositionPreference !== 'FILL'"
                        @click="$emit('roles', false)"
                        :src="roleImage(member.secondPositionPreference)">
                </highlightable>
            </template>

            <!-- Teammates' roles are shown the same way, but read only. -->
            <template v-if="showPositions && !member.isLocalMember">
                <img class="role" :src="roleImage(member.firstPositionPreference)" :title="positionName(member.firstPositionPreference)">
                <img
                    class="role"
                    v-if="member.firstPositionPreference !== 'FILL'"
                    :src="roleImage(member.secondPositionPreference)"
                    :title="positionName(member.secondPositionPreference)">
            </template>

            <!-- Swiftplay picks. Your own open the pick editor. -->
            <template v-if="showSlots && member.playerSlots && member.playerSlots.length">
                <highlightable v-for="(slot, idx) in member.playerSlots" :key="'slot' + idx">
                    <div class="pick" :class="{ editable: member.isLocalMember }" @click="member.isLocalMember && $emit('slot', idx)">
                        <img class="pick-champion" :src="championIcon(slot.championId)">
                        <img v-if="roleImage(slot.positionPreference)" class="pick-role" :src="roleImage(slot.positionPreference)">
                    </div>
                </highlightable>
            </template>

            <template v-if="showModeration && !member.isLocalMember">
                <!-- Gray crown: make this player the party owner. -->
                <i class="ion-ribbon-a promote" title="Make party owner" @click="$emit('promote')"></i>
                <!-- Whether this player may invite others; gold while they may. -->
                <i :class="[member.allowedInviteOthers ? 'ion-person-add' : 'ion-person', { allowed: member.allowedInviteOthers }]"
                   :title="member.allowedInviteOthers ? 'Can invite others (tap to stop)' : 'Allow inviting others'" @click="$emit('invite')"></i>
                <i class="ion-close-circled" title="Kick from the lobby" @click="$emit('kick')"></i>
            </template>
        </div>
    </div>
</template>

<script lang="ts">
    import Vue from "vue";
    import { Component, Prop } from "vue-property-decorator";
    import { LobbyMember } from "./lobby";
    import { POSITION_NAMES, roleImage as constantRoleImage } from "../../constants";
    import Root from "../root/root";
    import { OFFLINE_ICON } from "@/constants";
    import { summonerName, profileIconPath } from "@/util/summoner";

    @Component
    export default class LobbyMemberComponent extends Vue {
        $root: Root;

        @Prop()
        member: LobbyMember;

        @Prop()
        showPositions: boolean;

        @Prop()
        showModeration: boolean;

        @Prop()
        showSlots: boolean;

        championIcon(id: number): string {
            return this.$root.getAssetImage("/lol-game-data/assets/v1/champion-icons/" + (id > 0 ? id : -1) + ".png") || OFFLINE_ICON;
        }

        get summonerIcon(): string {
            const summoner = this.member.summoner;
            const iconId = summoner && typeof summoner.profileIconId === "number" ? summoner.profileIconId : this.member.summonerIconId;
            return this.$root.getAssetImage(profileIconPath(iconId)) || OFFLINE_ICON;
        }

        get name(): string {
            return summonerName(this.member.summoner, summonerName(this.member));
        }

        positionName(role: string): string {
            return POSITION_NAMES[role] || "No role";
        }

        // Import the roleImage helper from constants.
        roleImage = constantRoleImage;
    }
</script>

<style lang="stylus" scoped>
    .lobby-member
        display flex
        flex-direction row
        align-items center
        justify-content space-between
        margin 0 20px
        padding 20px 0
        border-bottom 1px solid rgba(255, 255, 255, 0.3)

        .left
            display flex
            flex-direction row
            align-items center
            flex 1
            min-width 0

        .left img
            flex-shrink 0
            box-sizing border-box
            width 110px
            height 110px
            border-radius 50%
            border 3px solid #ae8939

        .name
            margin-left 20px
            color white
            font-size 56px
            white-space nowrap
            overflow hidden
            text-overflow ellipsis

        .name i
            color #c8aa6e // gold, like League's party leader crown
            margin-right 8px

        .right
            display flex
            flex-direction row
            align-items center
            flex-shrink 0
            margin-left 12px
            color white
            font-size 70px

        .right i
            margin 20px 14px

            &.promote
                color #a09b8c // gray, so it reads apart from the leader's gold crown

            &.ion-person, &.ion-person-add
                color #a09b8c

                &.allowed
                    color #c8aa6e

        .right img.role
            width 85px
            height 85px
            margin 0 10px

        .pick
            position relative
            margin 0 8px

            .pick-champion
                display block
                width 100px
                height 100px
                box-sizing border-box
                border-radius 50%
                border 3px solid #785a28

            .pick-role
                position absolute
                right -10px
                bottom -10px
                width 50px
                height 50px
                border-radius 50%
                background-color rgb(1, 10, 19)

            &.editable .pick-champion
                border-color #c8aa6e
</style>
