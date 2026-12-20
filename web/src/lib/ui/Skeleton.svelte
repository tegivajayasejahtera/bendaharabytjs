<script lang="ts">
  let { variant = 'text', width, height }: { variant?: 'text' | 'title' | 'block'; width?: string; height?: string } = $props();
</script>

<span class="bd-skeleton bd-skeleton--{variant}" style:width style:height aria-hidden="true"></span>
