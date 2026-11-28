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

            <template v-if="showModeration && !member.isLocalMember">
                <i class="ion-ribbon-a" @click="$emit('promote')"></i>
                <i :class="member.allowedInviteOthers ? 'ion-person-add' : 'ion-person'" @click="$emit('invite')"></i>
                <i class="ion-close-circled" @click="$emit('kick')"></i>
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
            color #f0e6d3
            margin-right 4px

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

        .right img.role
            width 85px
            height 85px
            margin 0 10px
</style>
