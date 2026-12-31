<script setup lang="ts">
import SignIn from "../components/SignIn.vue";
import StartPage from "../components/StartPage.vue";
import { useReviewProvider } from "../stores/review";

const { account } = useReviewProvider();
</script>

<template>
	<SignIn v-if="account" :account="account" />
	<!-- Where there's no account, this address is like any other that leads nowhere. -->
	<StartPage v-else />
</template>
