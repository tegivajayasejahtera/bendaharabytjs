<script lang="ts">
  import { featureComponent, featureLoader } from '$lib/features/registry';
  import Skeleton from './Skeleton.svelte';
  let { feature, name, props = {} }: { feature: string; name: string; props?: Record<string, unknown> } = $props();
  const Comp = $derived(featureComponent(feature, name));
  const loader = $derived(Comp ? null : featureLoader(feature, name));
  const pending = $derived(loader ? loader() : null);
</script>

{#if Comp}
  <Comp {...props} />
{:else if pending}
  {#await pending}
    <div aria-hidden="true">
      <Skeleton variant="title" />
      <Skeleton variant="block" />
    </div>
  {:then Loaded}
    <Loaded {...props} />
  {:catch}
    <div aria-hidden="true">
      <Skeleton variant="title" />
      <Skeleton variant="block" />
    </div>
  {/await}
{:else}
  <div aria-hidden="true">
    <Skeleton variant="title" />
    <Skeleton variant="block" />
  </div>
{/if}
